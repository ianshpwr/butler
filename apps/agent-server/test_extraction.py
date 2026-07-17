"""
M3 standalone test: run the LangGraph extraction pipeline against a realistic
multi-topic mixed-language transcript, without going through a real voice
session. Confirms the graph, temporal normalization, and DB writes all work.
"""

import asyncio
import logging
import os
from datetime import datetime, timezone

from dotenv import load_dotenv

logging.basicConfig(level=logging.INFO)

load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

import db
from extraction import run_extraction

# A realistic 10-minute-style rant, multi-topic, mixed English/Hindi/Hinglish.
TEST_TRANSCRIPT = [
    {"role": "user", "text": "Hey so I have a bunch of stuff on my mind."},
    {"role": "agent", "text": "Go ahead, I'm listening."},
    {"role": "user", "text": "I need to call the dentist to reschedule my appointment."},
    {"role": "agent", "text": "Got it. When's that due?"},
    {"role": "user", "text": "Mujhe apna project proposal agle Friday tak submit karna hai."},
    {"role": "agent", "text": "Okay, noted."},
    {"role": "user", "text": "Also remind me to call my mom tomorrow evening around 7pm."},
    {"role": "agent", "text": "Sure, I'll remind you."},
    {"role": "user", "text": "I've been feeling really anxious about the hackathon lately, lots of pressure."},
    {"role": "agent", "text": "That sounds tough. Take care of yourself."},
    {"role": "user", "text": "I had this idea for an app that helps people track their water intake with a fun streak system."},
    {"role": "agent", "text": "That's a cool idea."},
    {"role": "user", "text": "Also I need to buy groceries this weekend, we're out of milk and eggs."},
    {"role": "agent", "text": "Okay."},
    {"role": "user", "text": "Rent is due on the 1st of next month, don't want to forget that."},
    {"role": "agent", "text": "Got it, noted the deadline."},
    {"role": "user", "text": "Um yeah I think that's mostly it, just rambling today."},
    {"role": "agent", "text": "Thanks for sharing, take care!"},
]


async def main():
    await db.init_pool()

    started_at = datetime.now(timezone.utc)
    fake_session_id = None

    pool = db.get_pool()
    from constants import DEFAULT_USER_ID
    import json

    fake_session_id = await pool.fetchval(
        """
        INSERT INTO sessions (user_id, started_at, ended_at, transcript, primary_language, timezone, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id
        """,
        DEFAULT_USER_ID,
        started_at,
        started_at,
        json.dumps(TEST_TRANSCRIPT),
        "hinglish",
        "Asia/Kolkata",
        "completed",
    )
    print(f"Created test session: {fake_session_id}")

    await run_extraction(str(fake_session_id), TEST_TRANSCRIPT, started_at, "Asia/Kolkata")

    print("\n--- EXTRACTED RECORDS ---")
    for table in ["tasks", "deadlines", "reminders", "ideas", "mood_entries"]:
        rows = await pool.fetch(
            f"SELECT * FROM {table} WHERE source_session_id = $1", fake_session_id
        )
        print(f"\n{table.upper()} ({len(rows)}):")
        for r in rows:
            d = {k: v for k, v in dict(r).items() if k != "embedding"}
            print(d)

    await db.close_pool()


if __name__ == "__main__":
    asyncio.run(main())
