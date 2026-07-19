/**
 * Browser voice-session client for /talk.
 *
 * Speaks the exact same WebSocket protocol as the mobile app — no new backend
 * logic. agent-server owns Gemini, extraction, and persistence; this is a thin
 * client that streams mic PCM up and plays agent PCM back.
 *
 * Protocol (see apps/agent-server/main.py):
 *   → {type:'session_start', timezone}   begin a session (server connects Gemini)
 *   → binary                              PCM16 mono @16 kHz mic audio
 *   → {type:'end_session'}                ask for the spoken recap, then close
 *   ← binary                              PCM16 mono @16 kHz agent audio
 *   ← {type:'transcript', role, text}
 *   ← {type:'interrupted'}                barge-in: drop queued playback now
 *   ← {type:'turn_complete'}
 *   ← {type:'session_saved', session_id}
 */

export type VoiceState =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "agent_speaking"
  | "closing"
  | "sorting";

export type VoiceSessionCallbacks = {
  onState: (state: VoiceState) => void;
  onLevel: (level: number) => void;
  onTranscript: (role: "user" | "agent", text: string) => void;
  onSaved: (sessionId: string) => void;
  onError: (message: string) => void;
  /** The mic permission prompt is on screen, waiting on the user. */
  onMicPrompt: (waiting: boolean) => void;
};

const SAMPLE_RATE = 16000;
const SORTING_MOMENT_MS = 2200;
const RECONNECT_DELAY_MS = 1500;
// getUserMedia stays pending for as long as the permission prompt is up — and
// forever if the user dismisses it without choosing. Past this, say so.
const MIC_PROMPT_HINT_MS = 1200;

/** agent-server WebSocket. Same endpoint the mobile client uses. */
export function agentServerWsUrl(): string {
  const configured = process.env.NEXT_PUBLIC_AGENT_SERVER_WS_URL;
  if (configured) return configured;
  if (typeof window !== "undefined") {
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
      return `${scheme}://${window.location.hostname}:8000/ws/session`;
    }
    return `${scheme}://${window.location.host}/ws/session`;
  }
  return "ws://localhost:8000/ws/session";
}

/** Thrown internally when the user backs out during start(). */
class StartCancelled extends Error {}

export class VoiceSession {
  private cb: VoiceSessionCallbacks;
  private url: string;

  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private outGain: GainNode | null = null;

  private state: VoiceState = "idle";
  private active = false; // a session is running (vs. standby)
  private disposed = false;
  private audioReady = false;

  // Playback scheduling
  private queued = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sortingTimer: ReturnType<typeof setTimeout> | null = null;
  private micPromptTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by cancel(), so a late-resolving start() abandons its work. */
  private startGeneration = 0;

  constructor(cb: VoiceSessionCallbacks, url = agentServerWsUrl()) {
    this.cb = cb;
    this.url = url;
  }

  private setState(s: VoiceState) {
    if (this.state === s || this.disposed) return;
    this.state = s;
    this.cb.onState(s);
  }

  getState(): VoiceState {
    return this.state;
  }

  // ---------------------------------------------------------------- socket

  /**
   * Open the socket before the user taps. The server holds it in standby and
   * only connects Gemini once session_start arrives, so this costs nothing
   * and makes the first tap instant.
   */
  prewarm() {
    if (this.disposed) return;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.cb.onError("Could not reach the voice server.");
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onmessage = (event) => this.onMessage(event);

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.disposed) return;
      if (this.active) {
        // Server closes after delivering the recap; if we never got
        // session_saved, the session ended some other way.
        this.active = false;
        this.teardownAudio();
        if (this.state !== "sorting") this.setState("idle");
      }
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.prewarm(), RECONNECT_DELAY_MS);
    };

    ws.onerror = () => {
      // onclose always follows; it owns the state transition.
    };
  }

  private onMessage(event: MessageEvent) {
    if (typeof event.data === "string") {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (payload.type) {
        case "transcript": {
          const role = payload.role === "user" ? "user" : "agent";
          this.cb.onTranscript(role, String(payload.text ?? ""));
          // The agent has started forming a reply but no audio has landed
          // yet — that gap is the honest "thinking" state.
          if (role === "agent" && this.state === "listening") {
            this.setState("thinking");
          }
          break;
        }
        case "interrupted":
          this.stopPlayback();
          if (this.active && this.state !== "closing") this.setState("listening");
          break;
        case "turn_complete":
          this.scheduleDrain();
          break;
        case "session_saved":
          this.onSessionSaved(String(payload.session_id ?? ""));
          break;
      }
      return;
    }

    // Binary frame: PCM16 mono @16 kHz from the agent.
    if (this.state !== "closing") this.setState("agent_speaking");
    this.playChunk(event.data as ArrayBuffer);
  }

  private onSessionSaved(sessionId: string) {
    this.active = false;
    this.stopCapture(); // stop the mic, let the recap finish playing
    this.setState("sorting");
    this.cb.onSaved(sessionId);
    if (this.sortingTimer) clearTimeout(this.sortingTimer);
    this.sortingTimer = setTimeout(() => {
      this.teardownAudio();
      if (!this.disposed && this.state === "sorting") this.setState("idle");
    }, SORTING_MOMENT_MS);
  }

  // ----------------------------------------------------------------- audio

  private async setupAudio(generation: number) {
    if (this.audioReady) {
      await this.ctx?.resume();
      return;
    }

    // Creating the context at 16 kHz makes the browser resample the mic for
    // us, and matches the rate agent-server sends audio back at.
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (ctx.sampleRate !== SAMPLE_RATE) {
      await ctx.close();
      throw new Error(
        `This browser forced a ${ctx.sampleRate} Hz audio context; ${SAMPLE_RATE} Hz is required.`
      );
    }
    await ctx.resume();

    // While the prompt is up this promise simply doesn't settle, so tell the
    // UI to explain itself rather than sitting on a silent spinner.
    this.micPromptTimer = setTimeout(
      () => this.cb.onMicPrompt(true),
      MIC_PROMPT_HINT_MS
    );
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true, // agent's own voice must not feed back as barge-in
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } finally {
      if (this.micPromptTimer) clearTimeout(this.micPromptTimer);
      this.micPromptTimer = null;
      this.cb.onMicPrompt(false);
    }

    // The user gave up on the prompt while it was pending.
    if (generation !== this.startGeneration) {
      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();
      throw new StartCancelled();
    }

    await ctx.audioWorklet.addModule("/mic-processor.js");
    const node = new AudioWorkletNode(ctx, "mic-processor");
    node.port.onmessage = (e: MessageEvent) => {
      const { pcm, level } = e.data as { pcm: ArrayBuffer; level: number };
      this.cb.onLevel(level);
      const ws = this.ws;
      if (this.active && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(pcm);
      }
    };

    const source = ctx.createMediaStreamSource(stream);
    source.connect(node);
    // The worklet emits no audio; this keeps it pulled by the graph without
    // routing the mic to the speakers.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ctx.destination);

    const outGain = ctx.createGain();
    outGain.connect(ctx.destination);

    this.ctx = ctx;
    this.stream = stream;
    this.node = node;
    this.source = source;
    this.outGain = outGain;
    this.audioReady = true;
  }

  private playChunk(buf: ArrayBuffer) {
    const ctx = this.ctx;
    const outGain = this.outGain;
    if (!ctx || !outGain || buf.byteLength === 0) return;

    const int16 = new Int16Array(buf);
    const f32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) f32[i] = int16[i] / 32768;

    const audioBuf = ctx.createBuffer(1, f32.length, SAMPLE_RATE);
    audioBuf.copyToChannel(f32, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(outGain);

    // Small lead so chunks butt up against each other without underrunning.
    const startAt = Math.max(ctx.currentTime + 0.03, this.nextPlayTime);
    src.start(startAt);
    this.nextPlayTime = startAt + audioBuf.duration;

    this.queued.add(src);
    src.onended = () => this.queued.delete(src);
  }

  /** Barge-in: drop everything queued so the agent stops mid-word. */
  private stopPlayback() {
    for (const src of this.queued) {
      try {
        src.stop();
      } catch {
        /* already ended */
      }
    }
    this.queued.clear();
    this.nextPlayTime = 0;
    if (this.drainTimer) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
  }

  /** After a turn ends, return to listening once queued audio finishes. */
  private scheduleDrain() {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.drainTimer) clearTimeout(this.drainTimer);
    const remainingMs = Math.max(0, (this.nextPlayTime - ctx.currentTime) * 1000);
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      if (this.disposed || !this.active) return;
      if (this.state === "agent_speaking" || this.state === "thinking") {
        this.setState("listening");
      }
    }, remainingMs + 60);
  }

  private stopCapture() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    try {
      this.source?.disconnect();
      this.node?.disconnect();
    } catch {
      /* already torn down */
    }
    this.source = null;
    this.node = null;
    this.audioReady = false;
  }

  private teardownAudio() {
    this.stopPlayback();
    this.stopCapture();
    const ctx = this.ctx;
    this.ctx = null;
    this.outGain = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
  }

  // -------------------------------------------------------------- lifecycle

  /** Called from a user gesture: mic permission and AudioContext need one. */
  async start() {
    if (this.active || this.disposed) return;
    const generation = ++this.startGeneration;
    this.setState("connecting");

    try {
      await this.setupAudio(generation);
    } catch (err) {
      if (err instanceof StartCancelled || generation !== this.startGeneration) return;
      this.setState("idle");
      const name = (err as { name?: string })?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.cb.onError(
          "Microphone access was blocked. Allow it in your browser's site settings, then try again."
        );
      } else if (name === "NotFoundError") {
        this.cb.onError("No microphone found.");
      } else {
        this.cb.onError((err as Error)?.message ?? "Could not start audio.");
      }
      return;
    }

    if (generation !== this.startGeneration) {
      this.teardownAudio();
      return;
    }

    const ws = await this.waitForOpenSocket();
    if (generation !== this.startGeneration) {
      this.teardownAudio();
      return;
    }
    if (!ws) {
      this.teardownAudio();
      this.setState("idle");
      this.cb.onError("Could not reach the voice server.");
      return;
    }

    this.active = true;
    ws.send(
      JSON.stringify({
        type: "session_start",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
    );
    this.setState("listening");
  }

  private async waitForOpenSocket(timeoutMs = 8000): Promise<WebSocket | null> {
    if (this.ws?.readyState === WebSocket.OPEN) return this.ws;
    this.prewarm();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.disposed) {
      if (this.ws?.readyState === WebSocket.OPEN) return this.ws;
      await new Promise((r) => setTimeout(r, 80));
    }
    return null;
  }

  /** Ask for the spoken recap; the server closes once it has been delivered. */
  end() {
    if (!this.active) return;
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "end_session" }));
      this.setState("closing");
      this.stopCaptureOnly();
    } else {
      this.active = false;
      this.teardownAudio();
      this.setState("idle");
    }
  }

  /** During the recap the user is done talking; stop the mic but keep playback. */
  private stopCaptureOnly() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  /**
   * Back out of a start that hasn't completed — most usefully when the mic
   * permission prompt is sitting there unanswered, since that promise may
   * never settle and would otherwise strand the UI.
   */
  cancel() {
    if (this.active) return;
    this.startGeneration++;
    if (this.micPromptTimer) {
      clearTimeout(this.micPromptTimer);
      this.micPromptTimer = null;
    }
    this.cb.onMicPrompt(false);
    this.teardownAudio();
    this.setState("idle");
  }

  dispose() {
    this.disposed = true;
    if (this.micPromptTimer) clearTimeout(this.micPromptTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.drainTimer) clearTimeout(this.drainTimer);
    if (this.sortingTimer) clearTimeout(this.sortingTimer);
    this.active = false;
    this.teardownAudio();
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
  }
}
