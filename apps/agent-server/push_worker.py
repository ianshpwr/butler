"""
M5/M7 reminders worker: polls for due reminders + deadlines and sends Expo push
notifications. Respects per-category notification toggles and quiet hours from
user_settings, and reschedules recurring reminders after they fire.

Notification tap opens the dashboard (web) — the mobile app stays voice-only,
it does not show an in-app reminders list.
"""

import logging
import os
from datetime import datetime, time as dt_time, timedelta
from zoneinfo import ZoneInfo

import httpx

import db
from constants import DEFAULT_USER_ID

logger = logging.getLogger("agent-server.push")

POLL_INTERVAL_SECONDS = 60
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
DASHBOARD_URL = os.environ.get("DASHBOARD_URL", "http://localhost:3000")

DEFAULT_SETTINGS = {
    "notify_reminders": True,
    "notify_deadlines": True,
    "quiet_hours_enabled": False,
    "quiet_start": None,
    "quiet_end": None,
    "timezone": "Asia/Kolkata",
}


async def get_settings(pool) -> dict:
    row = await pool.fetchrow(
        "SELECT notify_reminders, notify_deadlines, quiet_hours_enabled, "
        "quiet_start, quiet_end, timezone FROM user_settings WHERE user_id = $1",
        DEFAULT_USER_ID,
    )
    if row is None:
        return dict(DEFAULT_SETTINGS)
    return dict(row)


def in_quiet_hours(settings: dict) -> bool:
    if not settings.get("quiet_hours_enabled"):
        return False
    start: dt_time | None = settings.get("quiet_start")
    end: dt_time | None = settings.get("quiet_end")
    if start is None or end is None:
        return False
    tz = settings.get("timezone") or "UTC"
    now_local = datetime.now(ZoneInfo(tz)).time()
    if start <= end:
        return start <= now_local < end
    # Window wraps past midnight (e.g. 22:00 -> 07:00).
    return now_local >= start or now_local < end


async def send_expo_push(token: str, title: str, body: str, data: dict) -> bool:
    async with httpx.AsyncClient(timeout=10) as client:
        try:
            resp = await client.post(
                EXPO_PUSH_URL,
                json={
                    "to": token,
                    "title": title,
                    "body": body,
                    "data": data,
                    "sound": "default",
                },
                headers={"Content-Type": "application/json"},
            )
            resp.raise_for_status()
            result = resp.json()
            if result.get("data", {}).get("status") == "error":
                logger.warning("Expo push error for token %s: %s", token, result)
                return False
            return True
        except httpx.HTTPError:
            logger.exception("Failed to send push to token %s", token)
            return False


def next_occurrence(current, recurrence: str, recurrence_days: int | None):
    if recurrence == "daily":
        return current + timedelta(days=1)
    if recurrence == "weekly":
        return current + timedelta(weeks=1)
    if recurrence == "custom" and recurrence_days:
        return current + timedelta(days=recurrence_days)
    return None


async def poll_and_send():
    pool = db.get_pool()
    settings = await get_settings(pool)

    if in_quiet_hours(settings):
        return

    tokens = await pool.fetch("SELECT token FROM push_tokens")

    async def push_all(title: str, body: str, data: dict) -> bool:
        if not tokens:
            return False
        sent = False
        for row in tokens:
            ok = await send_expo_push(row["token"], title, body, data)
            sent = sent or ok
        return sent

    # --- Reminders ---
    if settings.get("notify_reminders", True):
        due = await pool.fetch(
            "SELECT id, title, remind_at, recurrence, recurrence_days FROM reminders "
            "WHERE remind_at <= now() AND status = 'pending' AND notified_at IS NULL "
            "AND deleted_at IS NULL"
        )
        if due and not tokens:
            logger.warning("%d reminder(s) due but no push tokens registered", len(due))
        for r in due:
            # Tone: gentle, never nagging — the notification is the thing
            # itself, not a demand about it.
            if await push_all(
                r["title"], "You asked me to remind you.",
                {"type": "reminder", "reminderId": str(r["id"]), "url": DASHBOARD_URL},
            ):
                nxt = next_occurrence(r["remind_at"], r["recurrence"], r["recurrence_days"])
                if nxt is not None:
                    await pool.execute(
                        "UPDATE reminders SET remind_at = $1, notified_at = NULL WHERE id = $2",
                        nxt, r["id"],
                    )
                    logger.info("Sent + rescheduled recurring reminder %s to %s", r["id"], nxt)
                else:
                    await pool.execute(
                        "UPDATE reminders SET notified_at = now() WHERE id = $1", r["id"]
                    )
                    logger.info("Sent push for reminder %s: %r", r["id"], r["title"])

    # --- Deadlines ---
    if settings.get("notify_deadlines", True):
        due_deadlines = await pool.fetch(
            "SELECT id, title FROM deadlines "
            "WHERE due_at <= now() AND status = 'open' AND notified_at IS NULL "
            "AND deleted_at IS NULL"
        )
        for d in due_deadlines:
            if await push_all(
                d["title"], "This is due around now.",
                {"type": "deadline", "deadlineId": str(d["id"]), "url": DASHBOARD_URL},
            ):
                await pool.execute(
                    "UPDATE deadlines SET notified_at = now() WHERE id = $1", d["id"]
                )
                logger.info("Sent push for deadline %s: %r", d["id"], d["title"])


async def run_worker():
    import asyncio

    logger.info("Reminders push worker started (polling every %ds)", POLL_INTERVAL_SECONDS)
    while True:
        try:
            await poll_and_send()
        except Exception:
            logger.exception("Error in reminders push worker loop")
        await asyncio.sleep(POLL_INTERVAL_SECONDS)
