"""
M0 relay test: simulate a mobile client talking to agent-server's /ws/session
WebSocket (instead of the real Gemini SDK directly, like test_live.py did).
This proves the FastAPI relay + resampling works before touching Expo.

Usage:
    source .venv/bin/activate
    python test_relay.py test_assets/sample.wav
"""

import asyncio
import json
import sys
import time
import wave

import websockets

CHUNK_MS = 100
INPUT_RATE = 16000
CHUNK_BYTES = int(INPUT_RATE * (CHUNK_MS / 1000) * 2)


async def main(clip_path: str):
    with wave.open(clip_path, "rb") as w:
        assert w.getframerate() == INPUT_RATE and w.getsampwidth() == 2 and w.getnchannels() == 1
        pcm = w.readframes(w.getnframes())

    # A real mic stream keeps sending frames (including silence) continuously, which is
    # how Gemini's server-side VAD detects the user stopped talking. A one-shot clip with
    # nothing following it gives VAD no signal that speech ended, so pad with trailing
    # silence to simulate a live mic that keeps streaming after the user goes quiet.
    trailing_silence = b"\x00\x00" * INPUT_RATE * 2  # 2s of silence
    pcm += trailing_silence

    out_audio = bytearray()
    transcripts = []
    t_input_end = None
    first_audio_at = None

    async with websockets.connect("ws://localhost:8000/ws/session", max_size=None) as ws:
        print("Connected to agent-server relay")

        async def sender():
            nonlocal t_input_end
            for i in range(0, len(pcm), CHUNK_BYTES):
                await ws.send(pcm[i : i + CHUNK_BYTES])
                await asyncio.sleep(CHUNK_MS / 1000)
            t_input_end = time.monotonic()
            print(f"Finished sending {len(pcm)} bytes of input audio")

        async def receiver():
            nonlocal first_audio_at
            async for message in ws:
                if isinstance(message, bytes):
                    if first_audio_at is None and t_input_end is not None:
                        first_audio_at = time.monotonic()
                        print(f"First audio byte back at t+{first_audio_at - t_input_end:.3f}s")
                    out_audio.extend(message)
                else:
                    payload = json.loads(message)
                    transcripts.append(payload)
                    print("EVENT:", payload)
                    if payload.get("type") == "turn_complete":
                        return

        send_task = asyncio.create_task(sender())
        recv_task = asyncio.create_task(receiver())
        await send_task
        try:
            await asyncio.wait_for(recv_task, timeout=20)
        except asyncio.TimeoutError:
            print("Timed out waiting for turn_complete")

        await ws.send(json.dumps({"type": "end_session"}))

    print("\n--- RESULTS ---")
    print(f"Output audio bytes received (resampled to 16kHz): {len(out_audio)}")
    print(f"Transcript events: {transcripts}")

    if out_audio:
        out_path = "test_relay_output.wav"
        with wave.open(out_path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(INPUT_RATE)
            w.writeframes(bytes(out_audio))
        print(f"Wrote {out_path} at {INPUT_RATE}Hz")


if __name__ == "__main__":
    clip = sys.argv[1] if len(sys.argv) > 1 else "test_assets/sample.wav"
    asyncio.run(main(clip))
