"""
M6 end-to-end test: drive TWO full voice sessions through the real agent-server
WebSocket relay (real Gemini Live API transcription + real extraction + real
pgvector dedupe), acting as a synthetic mobile client via macOS TTS. Confirms
the same task mentioned in two separate sessions merges into ONE row.

Server must be running on localhost:8000.

Usage:
    source .venv/bin/activate
    python test_dedupe_e2e.py
"""

import asyncio
import json
import os
import subprocess
import wave

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

import asyncpg
import websockets

INPUT_RATE = 16000
CHUNK_MS = 100
CHUNK_BYTES = int(INPUT_RATE * (CHUNK_MS / 1000) * 2)

SESSION_1_UTTERANCE = "I really need to get my bike repaired, the brakes have been squeaking a lot."
SESSION_2_UTTERANCE = "Oh I also still haven't gotten around to getting my bike repaired."


def say_to_pcm16k(text: str, out_path: str) -> bytes:
    aiff = out_path.replace(".wav", ".aiff")
    subprocess.run(["say", "-o", aiff, text], check=True)
    subprocess.run(
        ["afconvert", "-f", "WAVE", "-d", f"LEI16@{INPUT_RATE}", "-c", "1", aiff, out_path],
        check=True,
    )
    with wave.open(out_path, "rb") as w:
        return w.readframes(w.getnframes())


async def run_voice_session(utterance: str, label: str) -> str:
    """Streams one TTS utterance through the real WS relay, returns session transcript text."""
    pcm = say_to_pcm16k(utterance, f"test_assets/{label}.wav")
    # Trailing silence so server-side VAD detects end of speech.
    pcm += b"\x00\x00" * INPUT_RATE * 2

    transcript_lines = []
    async with websockets.connect("ws://localhost:8000/ws/session", max_size=None) as ws:
        await ws.send(json.dumps({"type": "session_start", "timezone": "Asia/Kolkata"}))

        async def sender():
            for i in range(0, len(pcm), CHUNK_BYTES):
                await ws.send(pcm[i : i + CHUNK_BYTES])
                await asyncio.sleep(CHUNK_MS / 1000)

        async def receiver():
            async for message in ws:
                if isinstance(message, bytes):
                    continue
                event = json.loads(message)
                if event.get("type") == "transcript" and event["role"] == "user":
                    transcript_lines.append(event["text"])
                if event.get("type") == "turn_complete":
                    return

        send_task = asyncio.create_task(sender())
        try:
            await asyncio.wait_for(receiver(), timeout=25)
        except asyncio.TimeoutError:
            pass
        send_task.cancel()
        await ws.send(json.dumps({"type": "end_session"}))

    print(f"[{label}] user transcript: {' '.join(transcript_lines)!r}")
    return " ".join(transcript_lines)


async def count_bike_tasks(conn):
    return await conn.fetch(
        "SELECT id, title, mention_count, array_length(merged_session_ids, 1) as merged_count "
        "FROM tasks WHERE title ILIKE '%bike%' OR title ILIKE '%brake%'"
    )


async def main():
    conn = await asyncpg.connect(os.environ["DATABASE_URL"])

    print("=== SESSION 1 ===")
    await run_voice_session(SESSION_1_UTTERANCE, "e2e_s1")
    print("Waiting for extraction to complete...")
    await asyncio.sleep(30)

    print("\n=== SESSION 2 ===")
    await run_voice_session(SESSION_2_UTTERANCE, "e2e_s2")
    print("Waiting for extraction to complete...")
    await asyncio.sleep(30)

    print("\n=== RESULT ===")
    rows = await count_bike_tasks(conn)
    print(f"Matching task rows: {len(rows)}")
    for r in rows:
        print(dict(r))

    if len(rows) == 1 and rows[0]["mention_count"] == 2:
        print("\n✅ PASS: one merged task, mention_count=2")
    else:
        print("\n❌ Unexpected result (see rows above)")

    await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
