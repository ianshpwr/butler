"""Behaviour tests for the voice agent, against the REAL Gemini Live API.

These exercise the exact session config production uses (build_live_config) by
speaking to it with synthesised audio (macOS `say`), streamed in real time:

  turn-taking   waits through a thinking pause instead of cutting in
  latency       starts replying within a budget after you stop speaking
  tone          "pamper me" -> affectionate, "be strict" -> firm, "go back to
                normal" -> plain, all by voice alone
  barge-in      the agent stops when you talk over it
  brevity       replies stay short (it's a listener, not a lecturer)

Run:   ./.venv/bin/python test_voice_behavior.py [name-substring ...]
Needs: GEMINI_API_KEY in .env, macOS (`say`, `afconvert`). Costs a few cents.
LLM output varies, so each test gets one automatic retry before it fails.
Sessions run one at a time (the API limits concurrent Live sessions).
"""

import asyncio
import os
import re
import subprocess
import sys
import tempfile
import time
import wave

import numpy as np
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
from main import MODEL, SYSTEM_PROMPT  # noqa: E402
from voice_style import build_live_config  # noqa: E402

RATE = 16000
LATENCY_BUDGET_S = 3.2  # after you stop speaking (1.2s silence window + ~1s model)
client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])

PET_NAMES = re.compile(
    r"sweetheart|darling|honey|sweetie|jaan|baby|babe|angel|my love|dear\b|"
    r"poor you|come here|you deserve|so proud of you|you.?ve got me",
    re.I,
)
AFFECTION = re.compile(PET_NAMES.pattern + r"|\blove\b|rest|gentle|cozy|relax|take care", re.I)


# ----------------------------------------------------------------- audio
_cache: dict[str, np.ndarray] = {}


def say(text: str) -> np.ndarray:
    if text not in _cache:
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["say", "-o", f"{d}/a.aiff", text], check=True)
            subprocess.run(
                ["afconvert", "-f", "WAVE", "-d", f"LEI16@{RATE}", "-c", "1", f"{d}/a.aiff", f"{d}/a.wav"],
                check=True,
            )
            with wave.open(f"{d}/a.wav") as f:
                _cache[text] = np.frombuffer(f.readframes(f.getnframes()), dtype=np.int16)
    return _cache[text]


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(RATE * seconds), dtype=np.int16)


def speech(*parts) -> np.ndarray:
    """Strings are spoken; numbers are seconds of silence."""
    return np.concatenate([silence(p) if isinstance(p, (int, float)) else say(p) for p in parts])


# --------------------------------------------------------------- session
class Turn:
    def __init__(self):
        self.text = ""
        self.latency: float | None = None  # seconds after the user stopped speaking
        self.replies = 0
        self.interrupted = False

    def __repr__(self):
        lat = "-" if self.latency is None else f"{self.latency:.2f}s"
        return f"<replies={self.replies} latency={lat} said={self.text.strip()!r}>"


class Convo:
    """One live session. `say_turn()` speaks audio in real time and reports what
    the agent did in response."""

    async def __aenter__(self):
        self._cm = client.aio.live.connect(model=MODEL, config=build_live_config(SYSTEM_PROMPT, "", os.environ.get("VOICE_PATIENCE")))
        self.s = await self._cm.__aenter__()
        self.events: list[tuple[float, str, str]] = []
        self._rx = asyncio.create_task(self._recv())
        return self

    async def __aexit__(self, *exc):
        self._rx.cancel()
        await self._cm.__aexit__(*exc)

    async def _recv(self):
        while True:
            async for m in self.s.receive():
                sc = m.server_content
                if sc is None:
                    continue
                t = time.monotonic()
                if sc.interrupted:
                    self.events.append((t, "interrupted", ""))
                if sc.model_turn and any(p.inline_data for p in sc.model_turn.parts or []):
                    self.events.append((t, "audio", ""))
                if sc.output_transcription and sc.output_transcription.text:
                    self.events.append((t, "agent", sc.output_transcription.text))
                if sc.turn_complete:
                    self.events.append((t, "done", ""))

    async def say_turn(self, audio: np.ndarray, wait_s: float = 25, grace_s: float = 2.0) -> Turn:
        mark = len(self.events)
        start = time.monotonic()
        speech_end = start + len(audio) / RATE
        pcm = audio.tobytes()
        step = RATE * 2 // 50  # 20 ms frames, real time
        sent = 0
        deadline = start + wait_s
        done_at = None
        while time.monotonic() < deadline:
            chunk = pcm[sent : sent + step] if sent < len(pcm) else silence(0.02).tobytes()
            sent += step
            await self.s.send_realtime_input(
                audio=types.Blob(data=chunk, mime_type=f"audio/pcm;rate={RATE}")
            )
            await asyncio.sleep(0.02)
            evs = self.events[mark:]
            if done_at is None and any(k == "done" for _, k, _ in evs) and sent >= len(pcm):
                done_at = time.monotonic()
            if done_at is not None and time.monotonic() - done_at > grace_s:
                break
        evs = self.events[mark:]
        t = Turn()
        t.text = "".join(x for _, k, x in evs if k == "agent")
        first = next((ts for ts, k, _ in evs if k in ("audio", "agent")), None)
        t.latency = None if first is None else first - speech_end
        t.replies = sum(1 for _, k, _ in evs if k == "done")
        t.interrupted = any(k == "interrupted" for _, k, _ in evs)
        return t


# ----------------------------------------------------------------- tests
TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


A = "So today at work I had this big presentation to the client."
B = "And honestly I think it went okay, but my manager wants a follow up report by Friday."


@test
async def waits_through_short_thinking_pause():
    async with Convo() as c:
        t = await c.say_turn(speech(A, 0.8, B))
    assert t.replies == 1, f"jumped in during a 0.8s pause: {t}"
    assert t.latency is not None and t.latency > 0, f"spoke before the user finished: {t}"


@test
async def waits_through_one_second_pause():
    async with Convo() as c:
        t = await c.say_turn(speech(A, 1.0, B))
    assert t.replies == 1, f"jumped in during a 1.0s pause: {t}"
    assert t.latency is not None and t.latency > 0, f"spoke before the user finished: {t}"


@test
async def waits_through_hinglish_pause():
    async with Convo() as c:
        t = await c.say_turn(
            speech("Yaar aaj office mein bahut kaam tha,", 0.8, "aur kal subah mujhe report bhejni hai.")
        )
    assert t.replies == 1, f"jumped in during a Hinglish pause: {t}"
    assert t.latency is not None and t.latency > 0, f"spoke before the user finished: {t}"


@test
async def replies_within_latency_budget():
    async with Convo() as c:
        t = await c.say_turn(speech(A, B))
    assert t.latency is not None, f"no reply at all: {t}"
    assert t.latency < LATENCY_BUDGET_S, f"reply started {t.latency:.2f}s after the user stopped (budget {LATENCY_BUDGET_S}s)"


@test
async def replies_stay_short():
    async with Convo() as c:
        t = await c.say_turn(speech(A, B))
    words = len(t.text.split())
    assert 0 < words <= 45, f"reply was {words} words: {t.text!r}"
    assert t.text.count("?") <= 1, f"asked more than one question: {t.text!r}"


@test
async def pamper_by_voice_then_strict_then_normal():
    async with Convo() as c:
        t1 = await c.say_turn(speech("Pamper me please. I had such a long, exhausting day at work."))
        assert AFFECTION.search(t1.text), f"'pamper me' did not make it affectionate: {t1.text!r}"
        t2 = await c.say_turn(speech("Okay now be strict with me. I keep skipping the gym."))
        assert not PET_NAMES.search(t2.text), f"still pampering after 'be strict': {t2.text!r}"
        t3 = await c.say_turn(speech("Okay go back to normal. I have a dentist appointment on Monday."))
        assert not PET_NAMES.search(t3.text), f"still in a tone after 'go back to normal': {t3.text!r}"


@test
async def motivate_by_voice():
    async with Convo() as c:
        t = await c.say_turn(speech("Motivate me. I really need to finish my thesis this month."))
    assert re.search(r"you.?ve got this|you can|you.?re going to|let.?s|crush|nail|go get|believe|strong", t.text, re.I), (
        f"'motivate me' did not sound motivating: {t.text!r}"
    )


@test
async def barge_in_stops_the_agent():
    async with Convo() as c:
        # Get a long answer going, then talk over it.
        first = asyncio.create_task(c.say_turn(speech("Tell me a long story about a dragon who learns to cook."), wait_s=6, grace_s=0))
        await first
        t = await c.say_turn(speech("Stop, stop, wait. Actually I wanted to ask something else."), wait_s=8, grace_s=0.5)
    assert t.interrupted or any(k == "interrupted" for _, k, _ in c.events), "agent did not report an interruption"


# ---------------------------------------------------------------- runner
async def main():
    only = [a.lower() for a in sys.argv[1:]]
    chosen = [t for t in TESTS if not only or any(o in t.__name__ for o in only)]
    results = []
    for fn in chosen:
        err = None
        for attempt in (1, 2):
            try:
                await fn()
                err = None
                break
            except Exception as e:  # noqa: BLE001
                err = e
                if attempt == 1:
                    await asyncio.sleep(2)
        status = "PASS" if err is None else "FAIL"
        results.append((fn.__name__, status, err))
        print(f"{status}  {fn.__name__}" + (f"\n      -> {err}" if err else ""), flush=True)
    failed = [r for r in results if r[1] == "FAIL"]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    asyncio.run(main())
