# Privacy — what this app does with what you say

This app holds unfiltered inner monologue. This document states exactly what
is sent where and what is kept, so nothing is a surprise. It is part of the
repo on purpose: if the code changes what it sends or stores, this file must
change in the same commit.

## What is sent to Google (Gemini)

1. **Live voice sessions** — your microphone audio is streamed from the
   mobile app to our `agent-server`, which relays it to the Gemini Live API
   for the real-time conversation. Gemini returns audio and text transcripts.
   The mobile app never talks to Google directly; only `agent-server` holds
   the API key.
2. **Extraction** — after a session ends, the full text transcript (both
   sides) is sent to the Gemini text API to be turned into tasks, events,
   reminders, ideas, and mood entries. Date phrases are sent in a second call
   for resolution. Task and idea titles are sent to the Gemini embedding API
   for duplicate detection.
3. **On-demand summaries** — if you press "Generate summary + English gloss"
   on a session, that transcript is sent to the Gemini text API.
4. **Continuity context** — session prompts may include a few of your recent
   open task titles so the agent can follow up naturally.

Google's handling of API data is governed by Google's own terms. No other
third party receives your content. Push notifications go through Expo's push
service and contain only the reminder/deadline title.

## What is stored, and where

- **Postgres (Neon)** holds everything: sessions, transcripts, and all
  extracted records, keyed to your user id.
- **Transcripts are encrypted at rest** (AES-256-GCM) with a key
  (`TRANSCRIPT_ENC_KEY`) that lives only in server env files, never in the
  repo. Someone with database access but not the key cannot read transcripts.
- Extracted records (task titles, quotes, moods) are stored unencrypted so
  the dashboard can query and group them. Each record keeps the exact
  transcript line (`source_quote`) it came from.
- **Deletes are soft** (recoverable) in normal use, so a mistaken click never
  destroys data. The one exception is below.

## Your controls

- **Export**: Settings → "Download export" gives you everything — decrypted
  transcripts included — as one JSON file.
- **Delete everything**: Settings → "Delete everything" permanently and
  unrecoverably erases all sessions, transcripts, and derived records after
  a typed confirmation. This is a hard delete, not a soft one.

## What is never collected

- No audio is stored — only text transcripts. Raw audio exists in memory
  during a live session and is gone when the session ends.
- No analytics or tracking SDKs in the mobile app or dashboard.
- No social features; nothing you say is visible to anyone else.
- Error reporting (Sentry) is optional, off unless `SENTRY_DSN` is set, and
  configured to not include request bodies or transcripts.
