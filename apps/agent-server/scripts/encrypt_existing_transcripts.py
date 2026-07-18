"""
One-off backfill: encrypt any plaintext transcripts already in the sessions
table. Safe to re-run — already-encrypted rows are skipped. Requires
TRANSCRIPT_ENC_KEY in .env.

Usage (from apps/agent-server): .venv/bin/python scripts/encrypt_existing_transcripts.py
"""

import asyncio
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

import db
from crypto_utils import ENC_MARKER, encrypt_transcript


async def main():
    if not os.environ.get("TRANSCRIPT_ENC_KEY"):
        print("TRANSCRIPT_ENC_KEY is not set — nothing to do.")
        return

    pool = await db.init_pool()
    rows = await pool.fetch("SELECT id, transcript FROM sessions")
    encrypted = skipped = 0
    for row in rows:
        stored = row["transcript"]
        if isinstance(stored, str):
            stored = json.loads(stored)
        if isinstance(stored, dict) and stored.get("enc") == ENC_MARKER:
            skipped += 1
            continue
        await pool.execute(
            "UPDATE sessions SET transcript = $2 WHERE id = $1",
            row["id"],
            encrypt_transcript(stored),
        )
        encrypted += 1
    print(f"Encrypted {encrypted} transcript(s), {skipped} already encrypted.")
    await db.close_pool()


asyncio.run(main())
