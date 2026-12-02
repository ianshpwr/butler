"""
Extraction pipeline (M3 revisit): LangGraph graph that turns a finished
session's transcript into enriched, provenance-carrying records.

Flow: extract (single whole-transcript Gemini call with atomicity rules)
      -> normalize_temporal (resolve relative dates)
      -> derive_priority (pure code: urgency language + deadline proximity)
      -> resolve (in-session dedupe)
      -> writer (persist, with cross-session semantic dedupe for tasks/ideas)

A single whole-transcript call replaced the old segmenter + per-category
extractors: task-boundary rules (self-correction, deadline-as-attribute,
compound splitting) need global context that isolated segments can't see.

The transcript is the immutable source of truth; this whole pipeline is a
derived layer that can be re-run. Session rows carry extraction_status so a
failure is never silent.
"""

import json
import logging
import os
import time
import traceback
import uuid
from datetime import datetime
from typing import TypedDict
from zoneinfo import ZoneInfo

from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from langgraph.graph import StateGraph, START, END

import db
from constants import DEFAULT_USER_ID

logger = logging.getLogger("agent-server.extraction")

TEXT_MODEL = "gemini-3.1-flash-lite"
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIM = 768
# Cosine distance threshold below which a new task/idea is considered the same
# as an existing one and gets merged instead of duplicated. Lower = stricter.
DEDUPE_DISTANCE_THRESHOLD = 0.15

CONFIDENCE_REVIEW_THRESHOLD = 0.6

# Cost-per-session accounting. Rates are USD per 1M tokens, env-overridable
# because pricing changes; tokens are the ground truth, dollars an estimate.
COST_INPUT_PER_1M = float(os.environ.get("GEMINI_COST_INPUT_PER_1M", "0.10"))
COST_OUTPUT_PER_1M = float(os.environ.get("GEMINI_COST_OUTPUT_PER_1M", "0.40"))

# Single-process, effectively-serialized extraction (single-user MVP); a
# plain module accumulator is fine. Reset by run_extraction.
_usage_acc = {"input": 0, "output": 0, "calls": 0}


def _record_usage(response) -> None:
    meta = getattr(response, "usage_metadata", None)
    if meta is None:
        return
    _usage_acc["input"] += meta.prompt_token_count or 0
    _usage_acc["output"] += meta.candidates_token_count or 0
    _usage_acc["calls"] += 1


class ExtractionState(TypedDict, total=False):
    session_id: str
    transcript_text: str
    started_at: datetime
    tz: str
    tasks: list[dict]
    events: list[dict]
    reminders: list[dict]
    ideas: list[dict]
    moods: list[dict]


def _client() -> genai.Client:
    import os

    return genai.Client(api_key=os.environ["GEMINI_API_KEY"])


def _generate_json(prompt: str, schema: dict, max_retries: int = 5) -> dict | list:
    client = _client()
    last_error = None
    for attempt in range(max_retries):
        try:
            result = client.models.generate_content(
                model=TEXT_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=schema,
                    temperature=0.0,
                ),
            )
            _record_usage(result)
            return json.loads(result.text or "null")
        except (genai_errors.ServerError, genai_errors.ClientError) as e:
            is_rate_limit = isinstance(e, genai_errors.ClientError) and e.code == 429
            if not (is_rate_limit or isinstance(e, genai_errors.ServerError)):
                raise
            last_error = e
            wait = 12 if is_rate_limit else 2**attempt
            logger.warning(
                "Gemini %s (attempt %d/%d), retrying in %ds: %s",
                "rate limit" if is_rate_limit else "server error",
                attempt + 1, max_retries, wait, e,
            )
            time.sleep(wait)
    raise last_error


def _embed(text: str, max_retries: int = 5) -> list[float]:
    client = _client()
    last_error = None
    for attempt in range(max_retries):
        try:
            result = client.models.embed_content(
                model=EMBEDDING_MODEL,
                contents=text,
                config=types.EmbedContentConfig(
                    output_dimensionality=EMBEDDING_DIM,
                    task_type="SEMANTIC_SIMILARITY",
                ),
            )
            return result.embeddings[0].values
        except (genai_errors.ServerError, genai_errors.ClientError) as e:
            is_rate_limit = isinstance(e, genai_errors.ClientError) and e.code == 429
            if not (is_rate_limit or isinstance(e, genai_errors.ServerError)):
                raise
            last_error = e
            wait = 12 if is_rate_limit else 2**attempt
            logger.warning("Embedding %s (attempt %d/%d), retrying in %ds",
                            "rate limit" if is_rate_limit else "server error",
                            attempt + 1, max_retries, wait)
            time.sleep(wait)
    raise last_error


# ---------------------------------------------------------------------------
# Main extractor — one call, whole transcript, explicit boundary rules
# ---------------------------------------------------------------------------

_STR = {"type": "STRING"}
_NUM = {"type": "NUMBER"}
_TAGS = {"type": "ARRAY", "items": {"type": "STRING"}}

EXTRACTION_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "tasks": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "title": _STR,
                    "context": _STR,
                    "source_quote": _STR,
                    "project": _STR,
                    "urgency": {"type": "STRING", "enum": ["high", "normal", "low"]},
                    "effort": {"type": "STRING", "enum": ["quick", "medium", "deep"]},
                    "due_at_text": _STR,
                    "remind_at_text": _STR,
                    "blocked_by": _STR,
                    "tags": _TAGS,
                    "confidence_score": _NUM,
                },
                "required": [
                    "title", "context", "source_quote", "project", "urgency",
                    "effort", "due_at_text", "remind_at_text", "blocked_by",
                    "tags", "confidence_score",
                ],
            },
        },
        "events": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "title": _STR,
                    "context": _STR,
                    "source_quote": _STR,
                    "due_at_text": _STR,
                    "tags": _TAGS,
                    "confidence_score": _NUM,
                },
                "required": ["title", "context", "source_quote", "due_at_text",
                             "tags", "confidence_score"],
            },
        },
        "reminders": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "title": _STR,
                    "context": _STR,
                    "source_quote": _STR,
                    "remind_at_text": _STR,
                    "tags": _TAGS,
                    "confidence_score": _NUM,
                },
                "required": ["title", "context", "source_quote", "remind_at_text",
                             "tags", "confidence_score"],
            },
        },
        "ideas": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "title": _STR,
                    "context": _STR,
                    "source_quote": _STR,
                    "tags": _TAGS,
                    "confidence_score": _NUM,
                },
                "required": ["title", "context", "source_quote", "tags",
                             "confidence_score"],
            },
        },
        "moods": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "mood": _STR,
                    "context": _STR,
                    "source_quote": _STR,
                    "confidence_score": _NUM,
                },
                "required": ["mood", "context", "source_quote", "confidence_score"],
            },
        },
    },
    "required": ["tasks", "events", "reminders", "ideas", "moods"],
}

EXTRACTION_PROMPT = """\
You are the extraction engine of a voice journaling app. The user rants \
freely — mixing English, Hindi, and Hinglish — and you turn what they said \
into structured records. All output fields are in English (except \
source_quote, which stays verbatim in the original language).

The transcript has "User:" and "Agent:" lines. Extract ONLY from User \
lines. Agent lines are context, never a source of records.

Record types:
- tasks: concrete actions the user has committed to doing.
- events: standalone dated occurrences with NO action attached ("Saturday \
  is Rohan's wedding"). If there is an action to take, it is a task with a \
  due date — NOT an event.
- reminders: explicit "remind me" requests with no underlying action-task \
  ("remind me about dad's birthday"). If the user wants a reminder to DO \
  something, that is a task with remind_at_text — never also a reminder.
- ideas: thoughts, plans, someday/maybe wishes worth remembering, but not \
  committed actions.
- moods: genuine expressions of emotional state.

TASK BOUNDARY RULES — the most important part:

1. SPLIT compound statements. A task is ONE atomic thing a person ticks \
off in one go. "I need to sort the scoring engine and also fix that \
dashboard bug" = 2 tasks.

2. DON'T over-split. Never invent sub-steps. "Call mom" is one task — not \
"find phone number" + "call mom".

3. Venting is NOT a task. Vague overwhelm with no specific action is a \
mood entry. "I'm so behind on everything" = mood. "I'm behind on the \
scraper tests" = task (catch up on scraper tests).

4. Hypotheticals and someday-wishes are ideas, not tasks. "Maybe I should \
learn Rust someday" = idea. "I have to submit the form by Friday" = task.

5. Self-correction: the user's LAST word wins. If they walk something back \
("...actually no, that's done" / "wo toh maine kar diya"), do NOT emit it \
at all. If they revise a detail (a date, a name), use the revised version.

6. A deadline or reminder is an ATTRIBUTE of its task, not a separate \
record. One dated action = ONE task carrying due_at_text (and \
remind_at_text if they asked to be reminded). Never emit the same thing as \
both a task and an event/reminder.

Task fields:
- title: short, imperative English. "Fix GCSS scoring engine bug".
- context: 1-2 English sentences of surrounding detail from the rant — why \
  it matters, what it relates to. Empty string if there is none.
- source_quote: the single User transcript line this came from, copied \
  EXACTLY, character for character, original language. Never paraphrase it.
- project: a short lowercase bucket inferred from content — "work", \
  "college", "personal", "health", "family", or the name of a specific \
  project if the user uses one. Invent new buckets freely when content \
  clearly belongs together; do not force everything into these examples.
- urgency: judge from LANGUAGE only (deadline proximity is computed \
  elsewhere). "high" = pressure words ("urgent", "really need to", "keep \
  forgetting", "so stressed about"). "low" = explicitly relaxed ("no rush", \
  "whenever", "at some point"). Otherwise "normal".
- effort: "quick" (under ~30 min: a call, a form, an email), "deep" (needs \
  a real focused block: debugging, writing, studying), else "medium".
- due_at_text / remind_at_text: the date/time phrase as said, translated \
  to English ("next Friday", "tomorrow 7pm", "by end of month"). Do NOT \
  resolve to absolute dates. Empty string if none.
- blocked_by: short free text only if the user says they are waiting on \
  something ("waiting on advisor reply"). Else empty string.
- tags: 0-3 short lowercase keywords. Don't repeat the project name.
- confidence_score: 0-1. How sure you are this is a real, current, \
  actionable commitment of the user. Ambiguous phrasing, unclear ownership \
  (someone else's task), or garbled transcription lower it.

Events, reminders, and ideas carry the same source_quote / context / tags / \
confidence_score conventions. Moods: `mood` is a short feeling phrase \
("anxious about deadlines", "drained"). Merge every expression of the SAME \
underlying feeling across the whole session into ONE entry — "I'm so \
behind, it's a mess" + "my head's all over the place" + "feeling scattered" \
is one overwhelmed entry, not three. Keep genuinely different feelings as \
separate entries (feeling aimless vs. sleeping badly). Do NOT log as moods: \
session-framing chatter ("okay brain dump time", "bear with me"), passing \
remarks about external events (a match result, the weather), or the \
agent's sympathy.

Ignore requests about HOW THE AGENT SPEAKS ("pamper me", "be strict", "calm \
me down", "speak slower", "go back to normal"): they are voice-style \
controls, not tasks, ideas or feelings, and the agent's affectionate or \
motivational tone is never itself a mood. Only log a feeling if the user \
actually expresses it in their own content.

EXAMPLE

Transcript:
User: okay brain dump time, it's all over the place today, bear with me
User: yaar aaj ka din bilkul bekaar tha, I'm so done with everything honestly
User: I need to sort out the scoring engine and also fix that dashboard bug, dono urgent hai
User: oh and the internship form, I have to submit it by Friday, keep forgetting yaar
User: maybe someday I should just build my own task app, sochta hoon kabhi
User: also call the dentist... actually nahi, wo maine kal hi kar liya tha
User: and Saturday shaam ko Rohan ki party hai
User: remind me about mummy ka birthday next Tuesday

Output:
{
  "tasks": [
    {"title": "Fix scoring engine", "context": "Urgent work item, mentioned alongside the dashboard bug.", "source_quote": "I need to sort out the scoring engine and also fix that dashboard bug, dono urgent hai", "project": "work", "urgency": "high", "effort": "deep", "due_at_text": "", "remind_at_text": "", "blocked_by": "", "tags": ["bug"], "confidence_score": 0.9},
    {"title": "Fix dashboard bug", "context": "Urgent work item, mentioned alongside the scoring engine.", "source_quote": "I need to sort out the scoring engine and also fix that dashboard bug, dono urgent hai", "project": "work", "urgency": "high", "effort": "medium", "due_at_text": "", "remind_at_text": "", "blocked_by": "", "tags": ["bug"], "confidence_score": 0.9},
    {"title": "Submit internship form", "context": "Keeps forgetting it; due Friday.", "source_quote": "oh and the internship form, I have to submit it by Friday, keep forgetting yaar", "project": "college", "urgency": "high", "effort": "quick", "due_at_text": "by Friday", "remind_at_text": "", "blocked_by": "", "tags": ["internship"], "confidence_score": 0.9}
  ],
  "events": [
    {"title": "Rohan's party", "context": "", "source_quote": "and Saturday shaam ko Rohan ki party hai", "due_at_text": "Saturday evening", "tags": ["social"], "confidence_score": 0.85}
  ],
  "reminders": [
    {"title": "Mom's birthday", "context": "", "source_quote": "remind me about mummy ka birthday next Tuesday", "remind_at_text": "next Tuesday", "tags": ["family"], "confidence_score": 0.9}
  ],
  "ideas": [
    {"title": "Build own task app", "context": "A someday thought, not a commitment.", "source_quote": "maybe someday I should just build my own task app, sochta hoon kabhi", "tags": ["app"], "confidence_score": 0.8}
  ],
  "moods": [
    {"mood": "fed up", "context": "Rough day, done with everything.", "source_quote": "yaar aaj ka din bilkul bekaar tha, I'm so done with everything honestly", "confidence_score": 0.9}
  ]
}

Why: the compound statement became 2 tasks (rule 1); the internship form is \
one task with its deadline as an attribute (rule 6); "call the dentist" was \
walked back so it does not appear (rule 5); the task-app thought is an idea \
(rule 4); the party is an event because there is no action; the birthday is \
a standalone reminder because there is no task attached; and the opening \
"brain dump time, it's all over the place" line produced NOTHING — \
describing the act of ranting is framing, not a mood.

Now extract from this transcript:

{transcript}
"""


def extract(state: ExtractionState) -> dict:
    prompt = EXTRACTION_PROMPT.replace("{transcript}", state["transcript_text"])
    result = _generate_json(prompt, EXTRACTION_SCHEMA)
    if not isinstance(result, dict):
        raise ValueError(f"Extractor returned non-object: {type(result)}")
    out = {k: result.get(k) or [] for k in ("tasks", "events", "reminders", "ideas", "moods")}
    logger.info(
        "Extractor produced %d tasks, %d events, %d reminders, %d ideas, %d moods",
        *(len(out[k]) for k in ("tasks", "events", "reminders", "ideas", "moods")),
    )
    return out


# ---------------------------------------------------------------------------
# Temporal normalizer
# ---------------------------------------------------------------------------

TEMPORAL_SCHEMA = {
    "type": "ARRAY",
    "items": {
        "type": "OBJECT",
        "properties": {
            "index": {"type": "INTEGER"},
            "resolved_iso": {
                "type": "STRING",
                "description": "ISO 8601 datetime with UTC offset, or empty string if unresolvable",
            },
        },
        "required": ["index", "resolved_iso"],
    },
}


def _resolve_datetimes_batch(
    phrases: list[str], started_at: datetime, tz: str
) -> list[datetime | None]:
    if not phrases:
        return []

    local_now = started_at.astimezone(ZoneInfo(tz)) if tz else started_at
    reference = local_now.strftime("%A, %Y-%m-%d %H:%M %Z")

    items_text = "\n".join(f"{i}: {p!r}" for i, p in enumerate(phrases))
    prompt = (
        f"The current reference date/time is {reference} (timezone: {tz or 'UTC'}). "
        "For each numbered date/time phrase below (as spoken by a user, possibly in English, "
        "Hindi, or Hinglish), resolve it to an absolute ISO 8601 datetime WITH UTC offset, "
        "relative to the reference date/time above. If a phrase has no time-of-day mentioned, "
        "use 09:00 local time as a reasonable default. If a phrase is too vague to resolve to a "
        "specific date, return an empty string for resolved_iso.\n\n"
        f"Phrases:\n{items_text}"
    )
    results = _generate_json(prompt, TEMPORAL_SCHEMA)

    resolved: list[datetime | None] = [None] * len(phrases)
    for item in results:
        idx = item.get("index")
        iso = item.get("resolved_iso")
        if idx is None or not iso or idx >= len(phrases):
            continue
        try:
            resolved[idx] = datetime.fromisoformat(iso)
        except ValueError:
            logger.warning("Could not parse resolved ISO datetime: %r", iso)
    return resolved


def normalize_temporal(state: ExtractionState) -> dict:
    """Resolve every dated text field in one batched call: task due dates,
    task reminders, event dates, standalone reminder times."""
    started_at = state["started_at"]
    tz = state["tz"]

    tasks = state.get("tasks", [])
    events = state.get("events", [])
    reminders = state.get("reminders", [])

    # (collection, item index, text field, resolved field)
    slots: list[tuple[list[dict], int, str, str]] = []
    for i, t in enumerate(tasks):
        if (t.get("due_at_text") or "").strip():
            slots.append((tasks, i, "due_at_text", "due_at"))
        if (t.get("remind_at_text") or "").strip():
            slots.append((tasks, i, "remind_at_text", "remind_at"))
    for i, e in enumerate(events):
        if (e.get("due_at_text") or "").strip():
            slots.append((events, i, "due_at_text", "due_at"))
    for i, r in enumerate(reminders):
        if (r.get("remind_at_text") or "").strip():
            slots.append((reminders, i, "remind_at_text", "remind_at"))

    resolved = _resolve_datetimes_batch(
        [coll[i][text_field] for coll, i, text_field, _ in slots], started_at, tz
    )
    for (coll, i, _, dt_field), value in zip(slots, resolved):
        coll[i][dt_field] = value

    return {"tasks": tasks, "events": events, "reminders": reminders}


# ---------------------------------------------------------------------------
# Priority derivation — pure code, no LLM
# ---------------------------------------------------------------------------

_URGENCY_RANK = {"high": 3, "normal": 2, "low": 1}
_RANK_PRIORITY = {3: "high", 2: "medium", 1: "low"}


def _derive_one_priority(urgency: str, due_at: datetime | None, reference: datetime) -> str:
    """Priority = max(urgency from language, urgency from deadline proximity).
    People rarely say "this is high priority" out loud — a close deadline
    must be able to raise priority on its own, and urgent language must be
    able to raise it without any deadline."""
    rank = _URGENCY_RANK.get(urgency, 2)
    if due_at is not None:
        hours_left = (due_at - reference).total_seconds() / 3600
        if hours_left <= 48:
            rank = 3
        elif hours_left <= 7 * 24:
            rank = max(rank, 2)
    return _RANK_PRIORITY[rank]


def derive_priority(state: ExtractionState) -> dict:
    tasks = state.get("tasks", [])
    for t in tasks:
        t["priority"] = _derive_one_priority(
            t.get("urgency", "normal"), t.get("due_at"), state["started_at"]
        )
    return {"tasks": tasks}


# ---------------------------------------------------------------------------
# Resolver (in-session dedupe)
# ---------------------------------------------------------------------------


def _dedupe(items: list[dict], key: str, threshold: float = 0.85) -> list[dict]:
    from difflib import SequenceMatcher

    kept: list[dict] = []
    for item in items:
        is_dup = False
        for existing in kept:
            ratio = SequenceMatcher(
                None, item[key].lower(), existing[key].lower()
            ).ratio()
            if ratio >= threshold:
                is_dup = True
                if item.get("confidence_score", 0) > existing.get("confidence_score", 0):
                    kept[kept.index(existing)] = item
                break
        if not is_dup:
            kept.append(item)
    return kept


def resolve(state: ExtractionState) -> dict:
    return {
        "tasks": _dedupe(state.get("tasks", []), "title"),
        "events": _dedupe(state.get("events", []), "title"),
        "reminders": _dedupe(state.get("reminders", []), "title"),
        "ideas": _dedupe(state.get("ideas", []), "title"),
        "moods": _dedupe(state.get("moods", []), "mood"),
    }


# ---------------------------------------------------------------------------
# Writer
# ---------------------------------------------------------------------------


def _clean(value) -> str | None:
    """Empty-string-to-None for optional text fields from the LLM."""
    if value is None:
        return None
    value = str(value).strip()
    return value or None


def _embedding_literal(embedding: list[float]) -> str:
    return "[" + ",".join(str(v) for v in embedding) + "]"


async def _write_with_semantic_dedupe(
    conn, table: str, session_id: uuid.UUID, title: str, embedding: list[float],
    task_fields: dict | None = None,
) -> uuid.UUID | None:
    """Returns the merged-into row id, or None if no match (caller inserts)."""
    status_filter = "AND status != 'done'" if table == "tasks" else ""
    embedding_str = _embedding_literal(embedding)

    match = await conn.fetchrow(
        f"""
        SELECT id, embedding <=> $1::vector AS distance
        FROM {table}
        WHERE user_id = $2 AND deleted_at IS NULL {status_filter}
        ORDER BY distance ASC
        LIMIT 1
        """,
        embedding_str,
        DEFAULT_USER_ID,
    )

    if match and match["distance"] is not None and match["distance"] < DEDUPE_DISTANCE_THRESHOLD:
        # A re-mention can supply details the first mention lacked (a deadline,
        # a reminder, a project). Fill gaps; never overwrite existing values,
        # which may be user edits.
        fill_update = ""
        args = [session_id, embedding_str, match["id"]]
        if table == "tasks":
            f = task_fields or {}
            fill_update = (
                ", due_at = COALESCE(due_at, $4), due_at_text = COALESCE(due_at_text, $5)"
                ", remind_at = COALESCE(remind_at, $6), remind_at_text = COALESCE(remind_at_text, $7)"
                ", project = COALESCE(project, $8)"
            )
            args += [f.get("due_at"), f.get("due_at_text"),
                     f.get("remind_at"), f.get("remind_at_text"), f.get("project")]
        await conn.execute(
            f"""
            UPDATE {table}
            SET mention_count = mention_count + 1,
                last_mentioned_at = now(),
                merged_session_ids = array_append(merged_session_ids, $1),
                embedding = $2::vector,
                updated_at = now()
                {fill_update}
            WHERE id = $3
            """,
            *args,
        )
        logger.info("Merged %s %r into existing row %s (distance=%.3f)", table, title, match["id"], match["distance"])
        return match["id"]
    return None


async def writer(state: ExtractionState) -> dict:
    pool = db.get_pool()
    session_id = uuid.UUID(state["session_id"])
    counts = {"tasks": 0, "events": 0, "reminders": 0, "ideas": 0, "moods": 0}
    merged = {"tasks": 0, "ideas": 0}

    async with pool.acquire() as conn:
        async with conn.transaction():
            for t in state.get("tasks", []):
                due_at_text = _clean(t.get("due_at_text"))
                remind_at_text = _clean(t.get("remind_at_text"))
                needs_review = (
                    t["confidence_score"] < CONFIDENCE_REVIEW_THRESHOLD
                    or (due_at_text is not None and t.get("due_at") is None)
                    or (remind_at_text is not None and t.get("remind_at") is None)
                )
                embedding = _embed(f"{t['title']}. {t.get('context') or ''}".strip())
                merged_id = await _write_with_semantic_dedupe(
                    conn, "tasks", session_id, t["title"], embedding,
                    task_fields={
                        "due_at": t.get("due_at"), "due_at_text": due_at_text,
                        "remind_at": t.get("remind_at"), "remind_at_text": remind_at_text,
                        "project": _clean(t.get("project")),
                    },
                )
                if merged_id is not None:
                    merged["tasks"] += 1
                    # A re-mention can carry a reminder the original lacked —
                    # materialize it so it fires, but never double-schedule.
                    if t.get("remind_at") is not None:
                        has_pending = await conn.fetchval(
                            "SELECT 1 FROM reminders WHERE task_id = $1 AND status = 'pending' "
                            "AND deleted_at IS NULL LIMIT 1",
                            merged_id,
                        )
                        if not has_pending:
                            await conn.execute(
                                """
                                INSERT INTO reminders (source_session_id, user_id, task_id, title,
                                    context, remind_at, remind_at_text, source_quote,
                                    confidence_score, needs_review)
                                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                                """,
                                session_id, DEFAULT_USER_ID, merged_id, t["title"],
                                _clean(t.get("context")), t["remind_at"], remind_at_text,
                                _clean(t.get("source_quote")), t["confidence_score"], needs_review,
                            )
                            counts["reminders"] += 1
                    continue
                task_id = await conn.fetchval(
                    """
                    INSERT INTO tasks (source_session_id, user_id, title, context, source_quote,
                        project, priority, effort, due_at, due_at_text, remind_at, remind_at_text,
                        blocked_by, tags, status, confidence_score, needs_review,
                        embedding, mention_count, last_mentioned_at, merged_session_ids)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                        $15, $16, $17, $18::vector, 1, now(), ARRAY[$1::uuid])
                    RETURNING id
                    """,
                    session_id, DEFAULT_USER_ID, t["title"], _clean(t.get("context")),
                    _clean(t.get("source_quote")), _clean(t.get("project")),
                    t.get("priority", "medium"), t.get("effort", "medium"),
                    t.get("due_at"), due_at_text, t.get("remind_at"), remind_at_text,
                    _clean(t.get("blocked_by")), t.get("tags") or [],
                    "blocked" if _clean(t.get("blocked_by")) else "todo",
                    t["confidence_score"], needs_review, _embedding_literal(embedding),
                )
                counts["tasks"] += 1

                # Materialize the task's reminder so the push worker fires it.
                if t.get("remind_at") is not None:
                    await conn.execute(
                        """
                        INSERT INTO reminders (source_session_id, user_id, task_id, title,
                            context, remind_at, remind_at_text, source_quote,
                            confidence_score, needs_review)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                        """,
                        session_id, DEFAULT_USER_ID, task_id, t["title"],
                        _clean(t.get("context")), t["remind_at"], remind_at_text,
                        _clean(t.get("source_quote")), t["confidence_score"], needs_review,
                    )
                    counts["reminders"] += 1

            # Standalone dated events with no action attached.
            for e in state.get("events", []):
                needs_review = e["confidence_score"] < CONFIDENCE_REVIEW_THRESHOLD or e.get("due_at") is None
                await conn.execute(
                    """
                    INSERT INTO deadlines (source_session_id, user_id, title, context,
                        source_quote, due_at, due_at_text, tags, confidence_score, needs_review)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                    """,
                    session_id, DEFAULT_USER_ID, e["title"], _clean(e.get("context")),
                    _clean(e.get("source_quote")), e.get("due_at"), _clean(e.get("due_at_text")),
                    e.get("tags") or [], e["confidence_score"], needs_review,
                )
                counts["events"] += 1

            # Standalone reminders with no underlying task.
            for r in state.get("reminders", []):
                needs_review = r["confidence_score"] < CONFIDENCE_REVIEW_THRESHOLD or r.get("remind_at") is None
                await conn.execute(
                    """
                    INSERT INTO reminders (source_session_id, user_id, title, context,
                        source_quote, remind_at, remind_at_text, tags, confidence_score, needs_review)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                    """,
                    session_id, DEFAULT_USER_ID, r["title"], _clean(r.get("context")),
                    _clean(r.get("source_quote")), r.get("remind_at"), _clean(r.get("remind_at_text")),
                    r.get("tags") or [], r["confidence_score"], needs_review,
                )
                counts["reminders"] += 1

            for i in state.get("ideas", []):
                needs_review = i["confidence_score"] < CONFIDENCE_REVIEW_THRESHOLD
                embedding = _embed(f"{i['title']}. {i.get('context') or ''}".strip())
                if await _write_with_semantic_dedupe(
                    conn, "ideas", session_id, i["title"], embedding
                ) is not None:
                    merged["ideas"] += 1
                    continue
                await conn.execute(
                    """
                    INSERT INTO ideas (source_session_id, user_id, title, context, source_quote,
                        tags, confidence_score, needs_review,
                        embedding, mention_count, last_mentioned_at, merged_session_ids)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector, 1, now(), ARRAY[$1::uuid])
                    """,
                    session_id, DEFAULT_USER_ID, i["title"], _clean(i.get("context")),
                    _clean(i.get("source_quote")), i.get("tags") or [],
                    i["confidence_score"], needs_review, _embedding_literal(embedding),
                )
                counts["ideas"] += 1

            for m in state.get("moods", []):
                needs_review = m["confidence_score"] < CONFIDENCE_REVIEW_THRESHOLD
                await conn.execute(
                    """
                    INSERT INTO mood_entries (source_session_id, user_id, mood, context,
                        source_quote, confidence_score, needs_review)
                    VALUES ($1, $2, $3, $4, $5, $6, $7)
                    """,
                    session_id, DEFAULT_USER_ID, m["mood"], _clean(m.get("context")),
                    _clean(m.get("source_quote")), m["confidence_score"], needs_review,
                )
                counts["moods"] += 1

    logger.info("Extraction writer persisted: %s (merged: %s)", counts, merged)
    return {}


# ---------------------------------------------------------------------------
# Graph
# ---------------------------------------------------------------------------


def build_graph(include_writer: bool = True):
    graph = StateGraph(ExtractionState)
    graph.add_node("extract", extract)
    graph.add_node("normalize_temporal", normalize_temporal)
    graph.add_node("derive_priority", derive_priority)
    graph.add_node("resolve", resolve)

    graph.add_edge(START, "extract")
    graph.add_edge("extract", "normalize_temporal")
    graph.add_edge("normalize_temporal", "derive_priority")
    graph.add_edge("derive_priority", "resolve")
    if include_writer:
        graph.add_node("writer", writer)
        graph.add_edge("resolve", "writer")
        graph.add_edge("writer", END)
    else:
        graph.add_edge("resolve", END)

    return graph.compile()


_graph = None


def get_graph():
    global _graph
    if _graph is None:
        _graph = build_graph()
    return _graph


def transcript_to_text(transcript: list[dict]) -> str:
    return "\n".join(
        f"{'User' if t['role'] == 'user' else 'Agent'}: {t['text']}" for t in transcript
    )


async def run_extraction_pure(
    transcript: list[dict], started_at: datetime, tz: str | None
) -> ExtractionState:
    """Run the pipeline WITHOUT the writer (no DB). Used by the eval harness."""
    graph = build_graph(include_writer=False)
    return await graph.ainvoke(
        {
            "session_id": "eval",
            "transcript_text": transcript_to_text(transcript),
            "started_at": started_at,
            "tz": tz or "UTC",
        }
    )


async def _set_extraction_status(session_id: str, status: str, error: str | None = None):
    pool = db.get_pool()
    await pool.execute(
        """
        UPDATE sessions
        SET extraction_status = $2,
            extraction_error = $3,
            extracted_at = CASE WHEN $2 = 'done' THEN now() ELSE extracted_at END
        WHERE id = $1
        """,
        uuid.UUID(session_id), status, error,
    )


async def run_extraction(session_id: str, transcript: list[dict], started_at: datetime, tz: str | None):
    """Extraction is a derived layer: the session transcript is already saved
    and immutable before this runs. Failure marks the session
    extraction_status='failed' with the error — never a silent drop."""
    transcript_text = transcript_to_text(transcript)
    if not transcript_text.strip():
        logger.info("Skipping extraction for session %s: empty transcript", session_id)
        await _set_extraction_status(session_id, "skipped")
        return

    await _set_extraction_status(session_id, "running")
    _usage_acc.update({"input": 0, "output": 0, "calls": 0})
    graph = get_graph()
    try:
        await graph.ainvoke(
            {
                "session_id": session_id,
                "transcript_text": transcript_text,
                "started_at": started_at,
                "tz": tz or "UTC",
            }
        )
        await _set_extraction_status(session_id, "done")
    except Exception:
        logger.exception("Extraction pipeline failed for session %s", session_id)
        try:
            await _set_extraction_status(
                session_id, "failed", traceback.format_exc(limit=5)
            )
        except Exception:
            logger.exception("Could not record extraction failure for session %s", session_id)
    finally:
        cost = (
            _usage_acc["input"] * COST_INPUT_PER_1M
            + _usage_acc["output"] * COST_OUTPUT_PER_1M
        ) / 1_000_000
        logger.info(
            "Extraction cost for session %s: %d calls, %d in / %d out tokens, ~$%.6f",
            session_id, _usage_acc["calls"], _usage_acc["input"], _usage_acc["output"], cost,
        )
        try:
            await db.get_pool().execute(
                "UPDATE sessions SET extraction_input_tokens = $2, "
                "extraction_output_tokens = $3, extraction_cost_usd = $4 WHERE id = $1",
                uuid.UUID(session_id), _usage_acc["input"], _usage_acc["output"], round(cost, 6),
            )
        except Exception:
            logger.exception("Could not persist extraction cost for session %s", session_id)
