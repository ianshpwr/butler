// AudioWorklet mic processor for /talk.
//
// Runs on the audio thread inside an AudioContext created at 16 kHz, so the
// browser has already resampled the mic to the rate agent-server expects —
// no manual resampling here. Batches ~80 ms of audio into PCM16 and posts it
// to the main thread, along with an RMS level so the orb can react to the
// user's voice immediately rather than waiting on the model.

const FRAME_SAMPLES = 1280; // 80 ms at 16 kHz

class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(FRAME_SAMPLES);
    this._n = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this._buf[this._n++] = channel[i];
      if (this._n < FRAME_SAMPLES) continue;

      const pcm = new Int16Array(FRAME_SAMPLES);
      let sumSquares = 0;
      for (let j = 0; j < FRAME_SAMPLES; j++) {
        const s = Math.max(-1, Math.min(1, this._buf[j]));
        pcm[j] = s < 0 ? s * 0x8000 : s * 0x7fff;
        sumSquares += s * s;
      }
      const level = Math.sqrt(sumSquares / FRAME_SAMPLES);
      this.port.postMessage({ pcm: pcm.buffer, level }, [pcm.buffer]);
      this._n = 0;
    }
    return true;
  }
}

registerProcessor("mic-processor", MicProcessor);
