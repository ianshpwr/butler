"""
M6 standalone test: run extraction on two separate sessions (as if days
apart) that both mention the same task, and confirm the writer merges them
into one row instead of creating a duplicate.
"""

import asyncio
import json
import os
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

import db
from constants import DEFAULT_USER_ID
from extraction import run_extraction

SESSION_1 = [
    {"role": "user", "text": "I need to renew my passport at some point."},
    {"role": "agent", "text": "Got it, noted."},
]

SESSION_2 = [
    {"role": "user", "text": "Oh also, I still haven't gotten around to renewing my passport."},
    {"role": "agent", "text": "Right, I remember. Still on the list."},
]


async def create_session(transcript, started_at):
    pool = db.get_pool()
    return await pool.fetchval(
        """
        INSERT INTO sessions (user_id, started_at, ended_at, transcript, primary_language, timezone, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id
        """,
        DEFAULT_USER_ID, started_at, started_at, json.dumps(transcript), "english", "Asia/Kolkata", "completed",
    )


async def main():
    await db.init_pool()
    pool = db.get_pool()

    now = datetime.now(timezone.utc)
    session1_id = await create_session(SESSION_1, now - timedelta(days=3))
    print(f"Session 1: {session1_id}")
    await run_extraction(str(session1_id), SESSION_1, now - timedelta(days=3), "Asia/Kolkata")

    session2_id = await create_session(SESSION_2, now)
    print(f"Session 2: {session2_id}")
    await run_extraction(str(session2_id), SESSION_2, now, "Asia/Kolkata")

    rows = await pool.fetch(
        "SELECT id, title, mention_count, last_mentioned_at, merged_session_ids, session_id "
        "FROM tasks WHERE title ILIKE '%passport%'"
    )
    print(f"\n--- MATCHING TASKS ({len(rows)}) ---")
    for r in rows:
        print(dict(r))

    await db.close_pool()


if __name__ == "__main__":
    asyncio.run(main())
