"""
Confirms the multi-turn fix: send two separate utterances over the SAME
WebSocket connection (no reconnect between them) and verify the second
turn's response shows the agent remembers the first (context retained).
"""

import asyncio
import json
import subprocess
import wave

import websockets

INPUT_RATE = 16000
CHUNK_MS = 100
CHUNK_BYTES = int(INPUT_RATE * (CHUNK_MS / 1000) * 2)


def say_to_pcm16k(text: str, out_path: str) -> bytes:
    aiff = out_path.replace(".wav", ".aiff")
    subprocess.run(["say", "-o", aiff, text], check=True)
    subprocess.run(
        ["afconvert", "-f", "WAVE", "-d", f"LEI16@{INPUT_RATE}", "-c", "1", aiff, out_path],
        check=True,
    )
    with wave.open(out_path, "rb") as w:
        return w.readframes(w.getnframes())


async def send_utterance(ws, pcm: bytes, label: str):
    trailing_silence = b"\x00\x00" * INPUT_RATE * 2
    payload = pcm + trailing_silence
    for i in range(0, len(payload), CHUNK_BYTES):
        await ws.send(payload[i : i + CHUNK_BYTES])
        await asyncio.sleep(CHUNK_MS / 1000)
    print(f"[{label}] finished sending")

    async for message in ws:
        if isinstance(message, bytes):
            continue
        event = json.loads(message)
        if event.get("type") == "transcript":
            print(f"[{label}] {event['role']}: {event['text']}")
        if event.get("type") == "turn_complete":
            print(f"[{label}] turn_complete")
            return


async def main():
    pcm1 = say_to_pcm16k(
        "My name is Ansh and my favorite color is blue.", "test_assets/mt1.wav"
    )
    pcm2 = say_to_pcm16k("What is my favorite color?", "test_assets/mt2.wav")

    async with websockets.connect("ws://localhost:8000/ws/session", max_size=None) as ws:
        print("Connected (single session for both turns)")
        await send_utterance(ws, pcm1, "turn1")
        await send_utterance(ws, pcm2, "turn2")
        await ws.send(json.dumps({"type": "end_session"}))

    print("\nIf turn2's answer correctly says 'blue', context was retained across turns.")


if __name__ == "__main__":
    asyncio.run(main())
