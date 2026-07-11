"""
M0 standalone test: talk to the real Gemini Live API directly (no FastAPI, no mobile),
send a short pre-recorded audio clip, and confirm we get audio + transcripts back.

Usage:
    source .venv/bin/activate
    python test_live.py path/to/clip.wav

Input clip must be 16-bit PCM mono WAV. Gemini Live expects 16kHz input;
this script resamples if the file's rate differs (uses afconvert on macOS).
"""

import asyncio
import os
import subprocess
import sys
import time
import wave

from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

MODEL = "models/gemini-3.1-flash-live-preview"
INPUT_RATE = 16000
OUTPUT_RATE = 24000
CHUNK_MS = 100
CHUNK_BYTES = int(INPUT_RATE * (CHUNK_MS / 1000) * 2)  # 16-bit mono


def ensure_16k_mono_pcm(path: str) -> str:
    with wave.open(path, "rb") as w:
        if w.getframerate() == INPUT_RATE and w.getnchannels() == 1 and w.getsampwidth() == 2:
            return path
    out_path = path.rsplit(".", 1)[0] + "_16k.wav"
    subprocess.run(
        ["afconvert", "-f", "WAVE", "-d", f"LEI16@{INPUT_RATE}", "-c", "1", path, out_path],
        check=True,
    )
    return out_path


async def main(clip_path: str):
    clip_path = ensure_16k_mono_pcm(clip_path)
    with wave.open(clip_path, "rb") as w:
        pcm = w.readframes(w.getnframes())

    api_key = os.environ["GEMINI_API_KEY"]
    client = genai.Client(api_key=api_key)

    config = types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        input_audio_transcription={},
        output_audio_transcription={},
        system_instruction="You are a warm, brief conversational voice assistant. Keep replies short.",
    )

    print(f"Connecting to {MODEL} ...")
    t_connect_start = time.monotonic()

    async with client.aio.live.connect(model=MODEL, config=config) as session:
        t_connected = time.monotonic()
        print(f"Connected in {t_connected - t_connect_start:.2f}s")

        # Stream the input clip in small chunks like a real mic stream would.
        for i in range(0, len(pcm), CHUNK_BYTES):
            chunk = pcm[i : i + CHUNK_BYTES]
            await session.send_realtime_input(
                audio=types.Blob(data=chunk, mime_type=f"audio/pcm;rate={INPUT_RATE}")
            )
            await asyncio.sleep(CHUNK_MS / 1000)

        t_input_end = time.monotonic()
        await session.send_realtime_input(audio_stream_end=True)
        print(f"Finished sending input audio ({len(pcm)} bytes) at t+{t_input_end - t_connected:.2f}s")

        out_audio = bytearray()
        input_transcript = ""
        output_transcript = ""
        first_audio_at = None
        turn_complete = False

        async for message in session.receive():
            sc = message.server_content
            if sc is None:
                continue
            if sc.input_transcription and sc.input_transcription.text:
                input_transcript += sc.input_transcription.text
            if sc.output_transcription and sc.output_transcription.text:
                output_transcript += sc.output_transcription.text
            if sc.model_turn and sc.model_turn.parts:
                for part in sc.model_turn.parts:
                    if part.inline_data and part.inline_data.data:
                        if first_audio_at is None:
                            first_audio_at = time.monotonic()
                            print(
                                f"First audio byte back at t+{first_audio_at - t_input_end:.3f}s "
                                "after input finished"
                            )
                        out_audio.extend(part.inline_data.data)
            if sc.turn_complete:
                turn_complete = True
                break

        t_end = time.monotonic()

    print("\n--- RESULTS ---")
    print(f"Total round trip (input end -> turn complete): {t_end - t_input_end:.2f}s")
    if first_audio_at:
        print(f"Latency to first audio byte: {first_audio_at - t_input_end:.3f}s")
    print(f"Turn complete: {turn_complete}")
    print(f"Input transcript (what Gemini heard):  {input_transcript!r}")
    print(f"Output transcript (what Gemini said):  {output_transcript!r}")
    print(f"Output audio bytes received: {len(out_audio)}")

    if out_audio:
        out_path = os.path.join(os.path.dirname(__file__), "test_output.wav")
        with wave.open(out_path, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(OUTPUT_RATE)
            w.writeframes(bytes(out_audio))
        print(f"Wrote response audio to {out_path}")


if __name__ == "__main__":
    clip = sys.argv[1] if len(sys.argv) > 1 else "../../test_assets/sample.wav"
    asyncio.run(main(clip))
