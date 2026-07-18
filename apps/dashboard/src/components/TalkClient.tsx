"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { VoiceSession, type VoiceState } from "@/lib/voice-session";

const STATUS: Record<VoiceState, string> = {
  idle: "Tap to talk",
  connecting: "One sec…",
  listening: "Listening…",
  thinking: "Thinking…",
  agent_speaking: "Speaking…",
  closing: "Wrapping up…",
  sorting: "Sorting your thoughts…",
};

const IN_SESSION: VoiceState[] = ["listening", "thinking", "agent_speaking"];

export function TalkClient() {
  const [state, setState] = useState<VoiceState>("idle");
  const [userLine, setUserLine] = useState("");
  const [agentLine, setAgentLine] = useState("");
  const [error, setError] = useState("");
  const [savedId, setSavedId] = useState("");
  const [micPrompt, setMicPrompt] = useState(false);

  const sessionRef = useRef<VoiceSession | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const agentBuffer = useRef("");

  useEffect(() => {
    const session = new VoiceSession({
      onState: (s) => {
        setState(s);
        // Reset the orb whenever we leave the mic-reactive state.
        if (s !== "listening" && orbRef.current) {
          orbRef.current.style.transform = "scale(1)";
        }
      },
      // Driven straight from mic amplitude, written to the DOM without a
      // re-render — the orb reacts to the voice, not to the model.
      onLevel: (level) => {
        const orb = orbRef.current;
        if (!orb) return;
        orb.style.transform = `scale(${1 + Math.min(1, level * 2.6) * 0.16})`;
      },
      onTranscript: (role, text) => {
        if (role === "user") {
          setUserLine(text);
          agentBuffer.current = "";
          setAgentLine("");
        } else {
          agentBuffer.current += text;
          setAgentLine(agentBuffer.current);
        }
      },
      onSaved: (id) => setSavedId(id),
      onError: (message) => setError(message),
      onMicPrompt: (waiting) => setMicPrompt(waiting),
    });

    sessionRef.current = session;
    session.prewarm(); // warm the socket so the first tap is instant

    return () => {
      session.dispose();
      sessionRef.current = null;
    };
  }, []);

  const onOrbClick = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    setError("");
    if (state === "idle") {
      setSavedId("");
      setUserLine("");
      setAgentLine("");
      agentBuffer.current = "";
      void session.start();
    } else if (IN_SESSION.includes(state)) {
      session.end();
    } else if (state === "connecting" && micPrompt) {
      // The permission prompt may never be answered; let them back out.
      session.cancel();
    }
    // closing / sorting are moments — taps do nothing.
  }, [state, micPrompt]);

  const inSession = IN_SESSION.includes(state);
  const busy =
    (state === "connecting" && !micPrompt) || state === "closing" || state === "sorting";

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-6 py-10">
      <Link
        href="/"
        className="absolute left-5 top-5 text-xs text-neutral-400 transition-colors hover:text-neutral-700"
      >
        ← Dashboard
      </Link>

      <div className="flex min-h-24 max-w-md flex-col items-center gap-2 text-center">
        {userLine && <p className="text-sm leading-relaxed text-neutral-500">{userLine}</p>}
        {agentLine && (
          <p className="text-base font-medium leading-relaxed text-neutral-900">{agentLine}</p>
        )}
      </div>

      <button
        type="button"
        onClick={onOrbClick}
        disabled={busy}
        aria-label={
          state === "idle"
            ? "Start talking"
            : inSession
              ? "Finish session"
              : state === "connecting" && micPrompt
                ? "Cancel waiting for microphone"
                : STATUS[state]
        }
        className="group relative my-10 flex h-40 w-40 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-4 focus-visible:ring-offset-neutral-50 disabled:cursor-default"
      >
        {/* Halo — breathes while the agent speaks or thinks */}
        <span
          className={`absolute inset-0 rounded-full bg-indigo-500/20 blur-2xl transition-opacity duration-500 ${
            state === "agent_speaking" || state === "thinking"
              ? "animate-pulse opacity-100"
              : state === "idle"
                ? "opacity-40"
                : "opacity-70"
          }`}
        />
        {/* Orb — scale is written directly from the mic level */}
        <div
          ref={orbRef}
          className={`relative flex h-32 w-32 items-center justify-center rounded-full shadow-lg transition-colors duration-300 ease-out ${
            state === "idle"
              ? "bg-indigo-500"
              : state === "listening"
                ? "bg-indigo-600"
                : state === "thinking"
                  ? "bg-indigo-400"
                  : state === "agent_speaking"
                    ? "bg-indigo-600"
                    : "bg-indigo-300"
          } ${state === "sorting" ? "animate-pulse" : ""}`}
          style={{ transition: "transform 70ms ease-out, background-color 300ms" }}
        >
          <span className="select-none text-sm font-semibold tracking-wide text-white">
            {state === "idle" ? "Talk" : inSession ? "Done" : ""}
          </span>
        </div>
      </button>

      <p className="text-sm text-neutral-500">
        {micPrompt && state === "connecting" ? "Waiting for microphone access…" : STATUS[state]}
      </p>

      {micPrompt && state === "connecting" && (
        <p className="mt-2 max-w-xs text-center text-xs leading-relaxed text-neutral-400">
          Allow the microphone in your browser&apos;s prompt. If you dismissed it, tap the orb
          to back out and try again.
        </p>
      )}

      {state === "sorting" && savedId && (
        <Link
          href={`/sessions/${savedId}`}
          className="mt-3 text-xs text-indigo-600 hover:underline"
        >
          See what this session produced →
        </Link>
      )}

      {error && (
        <p className="mt-6 max-w-sm text-center text-sm text-rose-600" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
