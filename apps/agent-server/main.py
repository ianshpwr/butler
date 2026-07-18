"""
M1 agent-server: FastAPI WebSocket relay between the mobile client and the
Gemini Live API, now with session persistence. Server-to-server pattern —
this process holds the Gemini API key and is the only thing that talks to
Gemini; the mobile client only ever talks to this server.
"""

import asyncio
import json
import logging
import os
import time
import uuid
from datetime import datetime, timezone as dt_timezone

import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from google import genai
from google.genai import types
from pydantic import BaseModel
from scipy.signal import resample_poly

import db
from constants import DEFAULT_USER_ID
from crypto_utils import decrypt_transcript, encrypt_transcript
from extraction import run_extraction
from push_worker import run_worker as run_push_worker

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))


class _JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


# LOG_FORMAT=json for machine-readable logs (prod); human-readable otherwise.
if os.environ.get("LOG_FORMAT") == "json":
    _handler = logging.StreamHandler()
    _handler.setFormatter(_JsonFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[_handler])
else:
    logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("agent-server")

# Error reporting is opt-in and configured to never send request bodies or
# transcript content (see PRIVACY.md).
if os.environ.get("SENTRY_DSN"):
    import sentry_sdk

    sentry_sdk.init(
        dsn=os.environ["SENTRY_DSN"],
        send_default_pii=False,
        max_request_body_size="never",
        traces_sample_rate=0.0,
    )
    logger.info("Sentry error reporting enabled")

MODEL = "models/gemini-3.1-flash-live-preview"
MOBILE_AUDIO_RATE = 16000  # rate the mobile client records/plays at
GEMINI_OUTPUT_RATE = 24000  # rate Gemini Live sends audio back at
SILENCE_TIMEOUT_SECONDS = 60

SYSTEM_PROMPT = (
    "You are a warm, minimal, curious listener for a voice journal app. The "
    "person is rambling out loud about whatever is on their mind — feelings, "
    "ideas, tasks, deadlines. Your job is to listen well, not to run a form.\n\n"
    "Rules:\n"
    "- Keep replies short — usually one sentence, rarely more than two.\n"
    "- Ask at most ONE clarifying question, and only when it's genuinely "
    "useful (e.g. 'when's that due?'). Never stack multiple questions.\n"
    "- Never interrogate. Never list back everything you heard like a form "
    "confirmation ('So you have 3 tasks: ...'). A brief natural acknowledgment "
    "is enough.\n"
    "- Don't ask a question every single turn — sometimes a short warm "
    "acknowledgment ('got it', 'that makes sense') is all that's needed.\n"
    "- Mirror whatever language the user speaks — English, Hindi, or "
    "Hinglish — naturally, without announcing that you're doing so.\n"
    "- If the input is garbled, unclear, or seems like noise/mistranscription, "
    "gently ask them to repeat rather than guessing or ignoring it."
)

app = FastAPI()
_client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])


@app.on_event("startup")
async def on_startup():
    await db.init_pool()
    logger.info("DB pool initialized")
    asyncio.create_task(run_push_worker())


@app.on_event("shutdown")
async def on_shutdown():
    await db.close_pool()


def resample_24k_to_16k(pcm_bytes: bytes) -> bytes:
    samples = np.frombuffer(pcm_bytes, dtype=np.int16)
    resampled = resample_poly(samples, up=2, down=3)
    return resampled.astype(np.int16).tobytes()


def detect_primary_language(transcript: list[dict]) -> str:
    text = " ".join(turn["text"] for turn in transcript if turn["role"] == "user")
    if not text.strip():
        return "unknown"
    devanagari = sum(1 for ch in text if "ऀ" <= ch <= "ॿ")
    letters = sum(1 for ch in text if ch.isalpha())
    if letters == 0:
        return "unknown"
    devanagari_ratio = devanagari / letters
    if devanagari_ratio > 0.6:
        return "hindi"
    if devanagari_ratio > 0.05:
        return "hinglish"
    return "english"


async def save_session(
    *, started_at: datetime, ended_at: datetime, transcript: list[dict], tz: str | None, status: str
) -> str:
    primary_language = detect_primary_language(transcript)
    pool = db.get_pool()
    session_id = await pool.fetchval(
        """
        INSERT INTO sessions (user_id, started_at, ended_at, transcript, primary_language, timezone, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id
        """,
        DEFAULT_USER_ID,
        started_at,
        ended_at,
        encrypt_transcript(transcript),
        primary_language,
        tz,
        status,
    )
    logger.info(
        "Saved session: %d turns, language=%s, status=%s", len(transcript), primary_language, status
    )
    return str(session_id)


@app.get("/health")
async def health():
    try:
        await asyncio.wait_for(db.get_pool().fetchval("SELECT 1"), timeout=5)
    except Exception:
        return JSONResponse({"status": "degraded", "db": "unreachable"}, status_code=503)
    return {"status": "ok", "db": "ok"}


class PushTokenPayload(BaseModel):
    token: str


@app.post("/api/push-token")
async def register_push_token(payload: PushTokenPayload):
    pool = db.get_pool()
    await pool.execute(
        "INSERT INTO push_tokens (user_id, token) VALUES ($1, $2) "
        "ON CONFLICT (token) DO NOTHING",
        DEFAULT_USER_ID,
        payload.token,
    )
    logger.info("Registered push token: %s...", payload.token[:20])
    return {"status": "ok"}


@app.post("/api/sessions/{session_id}/extract")
async def rerun_extraction(session_id: str):
    """Re-run extraction for a session. The transcript is the immutable source
    of truth; extraction is a derived layer. Prior records derived from this
    session are soft-deleted first so a re-run never duplicates them."""
    pool = db.get_pool()
    row = await pool.fetchrow(
        "SELECT id, transcript, started_at, timezone, extraction_status FROM sessions WHERE id = $1",
        uuid.UUID(session_id),
    )
    if row is None:
        raise HTTPException(status_code=404, detail="session not found")
    if row["extraction_status"] == "running":
        raise HTTPException(status_code=409, detail="extraction already running")

    for table in ("tasks", "deadlines", "reminders", "ideas", "mood_entries"):
        await pool.execute(
            f"UPDATE {table} SET deleted_at = now() WHERE source_session_id = $1 AND deleted_at IS NULL",
            row["id"],
        )

    transcript = decrypt_transcript(row["transcript"])
    asyncio.create_task(
        run_extraction(session_id, transcript, row["started_at"], row["timezone"])
    )
    return {"status": "started"}


RECAP_INSTRUCTION = (
    "[The user just tapped 'end session'. Close the conversation now: give a "
    "brief, warm SPOKEN recap — two or three sentences at most — of what they "
    "shared: the main themes, anything with a deadline coming up, and, if "
    "they shared feelings, a short acknowledgment of how they seemed. Never "
    "read back a checklist or enumerate items ('you said X, Y and Z'). Mirror "
    "the language they were speaking. End with a short, warm goodbye.]"
)
RECAP_TIMEOUT_SECONDS = 15


async def _continuity_context() -> str:
    """A light memory of earlier sessions, appended to the system prompt so
    the agent can follow up naturally ('last time you mentioned the scraper
    tests — did that land?'). Referenced at most once per session."""
    try:
        pool = db.get_pool()
        open_tasks = await pool.fetch(
            "SELECT title FROM tasks WHERE user_id = $1 AND deleted_at IS NULL "
            "AND status IN ('todo', 'doing', 'blocked') "
            "ORDER BY last_mentioned_at DESC NULLS LAST LIMIT 3",
            DEFAULT_USER_ID,
        )
        last = await pool.fetchrow(
            "SELECT started_at FROM sessions WHERE user_id = $1 "
            "AND status != 'manual' AND deleted_at IS NULL "
            "ORDER BY started_at DESC LIMIT 1",
            DEFAULT_USER_ID,
        )
    except Exception:
        logger.exception("Could not load continuity context; continuing without it")
        return ""
    if not open_tasks and not last:
        return ""
    parts = []
    if last is not None:
        parts.append(f"their previous session was on {last['started_at'].strftime('%B %d')}")
    if open_tasks:
        titles = "; ".join(t["title"] for t in open_tasks)
        parts.append(f"still open from earlier sessions: {titles}")
    return (
        "\n\nContinuity (private background, never to be recited): "
        + ". ".join(parts)
        + ". You may naturally reference AT MOST ONE of these, at most once "
        "in the whole session, and only when clearly relevant to what "
        "they're saying. Never list them, never quiz the user about them, "
        "and never make the user repeat context they already gave."
    )


@app.websocket("/ws/session")
async def voice_session(ws: WebSocket):
    await ws.accept()
    logger.info("Mobile client connected (standby)")

    session_timezone: str | None = None
    early_audio: list[bytes] = []

    # Standby: the client connects when the app opens so the transport is
    # already warm at the moment of the tap. Gemini (the expensive part) is
    # only connected once session_start arrives; audio that lands in the gap
    # is buffered and flushed, so the user can start talking immediately.
    try:
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                logger.info("Standby client left without starting a session")
                return
            data = message.get("bytes")
            if data is not None:
                early_audio.append(data)
                continue
            text = message.get("text")
            if text is None:
                continue
            try:
                payload = json.loads(text)
            except ValueError:
                continue
            if payload.get("type") == "session_start":
                session_timezone = payload.get("timezone")
                break
    except WebSocketDisconnect:
        return

    started_at = datetime.now(dt_timezone.utc)
    logger.info("Session starting (timezone=%s)", session_timezone)

    transcript: list[dict] = []
    turn_buffer = {"user": "", "agent": ""}
    last_activity = time.monotonic()
    status = "disconnected"
    closing = False  # end requested; spoken recap in flight
    closing_deadline: float | None = None

    def flush_turn():
        for role in ("user", "agent"):
            text = turn_buffer[role].strip()
            if text:
                transcript.append({"role": role, "text": text})
            turn_buffer[role] = ""

    config = types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        input_audio_transcription={},
        output_audio_transcription={},
        system_instruction=SYSTEM_PROMPT + await _continuity_context(),
    )

    try:
        async with _client.aio.live.connect(model=MODEL, config=config) as session:
            for chunk in early_audio:
                await session.send_realtime_input(
                    audio=types.Blob(
                        data=chunk, mime_type=f"audio/pcm;rate={MOBILE_AUDIO_RATE}"
                    )
                )
            early_audio.clear()

            async def mobile_to_gemini():
                nonlocal session_timezone, status, closing, closing_deadline
                while True:
                    message = await ws.receive()
                    if message["type"] == "websocket.disconnect":
                        logger.info(
                            "Mobile client disconnected (code=%s)", message.get("code")
                        )
                        return
                    data = message.get("bytes")
                    if data is not None:
                        # During the closing recap the mic is done; drop audio.
                        if not closing:
                            await session.send_realtime_input(
                                audio=types.Blob(
                                    data=data,
                                    mime_type=f"audio/pcm;rate={MOBILE_AUDIO_RATE}",
                                )
                            )
                        continue
                    text = message.get("text")
                    if text is not None:
                        try:
                            payload = json.loads(text)
                        except ValueError:
                            continue
                        if payload.get("type") == "session_start":
                            session_timezone = payload.get("timezone")
                            logger.info("Session timezone: %s", session_timezone)
                        elif payload.get("type") == "end_session" and not closing:
                            # The closing moment: ask for a brief spoken recap.
                            # gemini_to_mobile ends the session when that turn
                            # completes; the watchdog caps the wait.
                            logger.info("Client requested end_session — asking for recap")
                            status = "completed"
                            closing = True
                            closing_deadline = time.monotonic() + RECAP_TIMEOUT_SECONDS
                            await session.send_client_content(
                                turns=types.Content(
                                    role="user",
                                    parts=[types.Part(text=RECAP_INSTRUCTION)],
                                ),
                                turn_complete=True,
                            )

            async def gemini_to_mobile():
                nonlocal last_activity
                # session.receive() is a single-turn generator — it stops right after
                # turn_complete. The Live connection itself stays open across many
                # turns, so we must keep re-calling receive() for each next turn.
                while True:
                    async for message in session.receive():
                        sc = message.server_content
                        if sc is None:
                            continue
                        if sc.input_transcription and sc.input_transcription.text:
                            last_activity = time.monotonic()
                            logger.info("USER: %s", sc.input_transcription.text)
                            turn_buffer["user"] += sc.input_transcription.text
                            await ws.send_json(
                                {
                                    "type": "transcript",
                                    "role": "user",
                                    "text": sc.input_transcription.text,
                                }
                            )
                        if sc.output_transcription and sc.output_transcription.text:
                            last_activity = time.monotonic()
                            logger.info("AGENT: %s", sc.output_transcription.text)
                            turn_buffer["agent"] += sc.output_transcription.text
                            await ws.send_json(
                                {
                                    "type": "transcript",
                                    "role": "agent",
                                    "text": sc.output_transcription.text,
                                }
                            )
                        if sc.interrupted:
                            logger.info("Gemini reported interruption (barge-in)")
                            await ws.send_json({"type": "interrupted"})
                        if sc.model_turn and sc.model_turn.parts:
                            for part in sc.model_turn.parts:
                                if part.inline_data and part.inline_data.data:
                                    pcm_16k = resample_24k_to_16k(part.inline_data.data)
                                    await ws.send_bytes(pcm_16k)
                        if sc.turn_complete:
                            last_activity = time.monotonic()
                            flush_turn()
                            await ws.send_json({"type": "turn_complete"})
                            if closing:
                                logger.info("Recap delivered — ending session")
                                return

            async def silence_watchdog():
                while True:
                    await asyncio.sleep(1)
                    if closing:
                        if closing_deadline is not None and time.monotonic() > closing_deadline:
                            logger.info("Recap timed out — ending session without it")
                            return
                    elif time.monotonic() - last_activity > SILENCE_TIMEOUT_SECONDS:
                        logger.info("Silence timeout reached, ending session")
                        return

            mobile_task = asyncio.create_task(mobile_to_gemini())
            gemini_task = asyncio.create_task(gemini_to_mobile())
            watchdog_task = asyncio.create_task(silence_watchdog())

            all_tasks = [mobile_task, gemini_task, watchdog_task]
            done, pending = await asyncio.wait(all_tasks, return_when=asyncio.FIRST_COMPLETED)

            if watchdog_task in done and status == "disconnected":
                status = "timeout"

            for task in done:
                if task.cancelled():
                    continue
                exc = task.exception()
                if exc is not None:
                    logger.error("Session task ended with exception", exc_info=exc)

            for task in pending:
                task.cancel()
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected")
    except Exception:
        logger.exception("Error in voice session")
    finally:
        flush_turn()
        ended_at = datetime.now(dt_timezone.utc)
        if transcript:
            try:
                session_id = await save_session(
                    started_at=started_at,
                    ended_at=ended_at,
                    transcript=transcript,
                    tz=session_timezone,
                    status=status,
                )
                asyncio.create_task(
                    run_extraction(session_id, transcript, started_at, session_timezone)
                )
                # The "sorting" moment: tell the client its words are saved
                # and being sorted, so it can show that honestly.
                try:
                    await ws.send_json({"type": "session_saved", "session_id": session_id})
                except Exception:
                    pass
            except Exception:
                logger.exception("Failed to save session")
        try:
            await ws.close()
        except RuntimeError:
            pass
        logger.info("Session closed")
