# Voice Journal App — Full Project PRD & Milestone Build Plan

> Build this ONE MILESTONE AT A TIME. After finishing a milestone, stop, run its exit criteria as a real test, and report the result back before starting the next one. Do not build ahead of the current milestone even if it seems efficient to combine steps.

## What this is

A mobile app for one-on-one voice-to-voice conversation — the user rambles about anything (feelings, ideas, tasks, deadlines, reminders) and everything gets automatically extracted and sorted into a clean web dashboard. The mobile app is **voice only** — no forms, no manual sorting. All intelligence (language, extraction, storage, scheduling) lives server-side.

## Core product principle (do not violate)

- **Mobile app = thin client.** It streams mic audio to the backend and plays audio back. It does not run any LLM logic, extraction, or business rules locally. It is not a general-purpose app screen — it is the voice conversation, full stop.
- **Dashboard = source of truth.** Everything the conversation produces — tasks, deadlines, reminders, ideas, mood entries — surfaces here, always in English, regardless of what language the conversation happened in.
- **The conversation must never feel like data entry.** The agent is a warm, minimal listener. It clarifies sparingly ("when's that due?") and never interrogates.

## Tech stack (final — do not deviate without asking)

- **Mobile app:** Expo / React Native.
- **Voice agent:** Gemini Live API — native audio-to-audio, NOT a cascade of separate STT/LLM/TTS services. Use a standard conversational Live model (e.g. `gemini-3.1-flash-live-preview` or the current equivalent — check the latest model ID at build time), NOT the `-live-translate-` variant (that's for interpreting between two speakers, wrong use case).
  - Enable `inputAudioTranscription` and `outputAudioTranscription` in the session config — gives clean text transcripts of both sides without a separate STT step.
  - The model auto-detects and mirrors the user's spoken language (English ↔ Hindi ↔ Hinglish) — no manual language routing needed, this is native to the Live API.
  - Barge-in / interruption handling is native to the API — verify it works, don't rebuild it.
- **Database:** Postgres, via Neon. Relational data (sessions → tasks/deadlines/reminders/ideas/mood, all FK'd), plus pgvector extension for semantic dedupe in M6.
- **Extraction pipeline:** LangGraph, triggered on session end.
- **Backend:** FastAPI (fits LangGraph better than Node).
- **Dashboard:** Next.js.
- **Reminders:** worker polling due reminders → Expo Push / FCM notifications, in-app only. No email/SMS channel.
- **Design system:** clean iOS-native feel — SF Pro / Inter typography, soft neutral base + one accent color, glassmorphism used sparingly (session overlay, modals, tab bar) — not applied everywhere.

## Repo structure

```
/apps
  /mobile          — Expo app (voice screen only)
  /dashboard       — Next.js app
  /agent-server    — FastAPI backend: Live API session handling, extraction pipeline, reminders worker
/packages
  /shared-types    — shared TS types between mobile/dashboard (session, task, reminder, etc.)
.env.example       — documents required env vars, no real values
.gitignore         — must include .env, *.env.local
```

## Secrets handling — non-negotiable

- `GEMINI_API_KEY` and `DATABASE_URL` live in `agent-server/.env`, loaded via env var. Never hardcoded, never committed.
- `.env` must be in `.gitignore` from the very first commit — confirm this before the first commit, not after.
- The mobile client never talks to Gemini or Postgres directly — everything proxies through `agent-server`.

---

## M0 — Gemini Live Voice Loop

**Goal:** Prove the core voice loop works end-to-end before anything else gets built. Highest-risk part of the project — get it right first.

**Tasks:**
1. Scaffold the repo per the structure above. Initialize `agent-server` (FastAPI), `mobile` (Expo), empty `dashboard` placeholder (not needed yet).
2. `agent-server`: Gemini Live session handler. Server-to-server pattern — backend holds the key, connects to Live API via WebSocket, relays audio to/from the mobile client over its own WebSocket. Config: `responseModalities: ['AUDIO']`, `inputAudioTranscription: {}`, `outputAudioTranscription: {}`. System prompt can be minimal for now — full personality tuning happens in M1.
3. **Test this standalone against the real Gemini API using the `.env` key before touching the mobile client.** Write a small script that sends a short audio clip and confirms audio + transcript come back correctly.
4. `mobile`: minimal voice screen. Connect to `agent-server`'s WebSocket, stream mic audio up, play audio back. No auth, no persistence, no UI polish — just a mic button/orb and start/stop. Implement barge-in (client stops playback when told to; the API does the heavy lifting).
5. Manual test: real conversation, English then switch to Hindi mid-conversation, then back.

**Exit criteria:** 3–5 min conversation on a real phone, switching English ↔ Hindi, feels responsive (perceived latency under ~800ms), agent mirrors language correctly, barge-in works cleanly, transcript captured correctly for both languages.

**Out of scope:** persistence, dashboard, extraction, reminders, design polish.

**Report back:** model ID used, measured latency, and a sample transcript before starting M1.

---

## M1 — Agent Personality + Session Persistence

**Goal:** Make the agent feel like a good listener, and start saving sessions.

**Tasks:**
1. Iterate the system prompt: warm, minimal, curious listener. Light clarifying questions only when genuinely useful ("when's that due?"). Never interrogates, never lists back what it heard like a form confirmation, never asks more than one question in a row.
2. Decide and implement session lifecycle: **start** = explicit tap-to-talk (not always-listening — simpler, better for privacy and battery); **end** = explicit "I'm done" button/phrase OR a silence timeout (~60s) as fallback.
3. Postgres schema: `sessions(id uuid, user_id uuid, started_at timestamptz, ended_at timestamptz, transcript jsonb, primary_language text, timezone text, status text)`. `transcript` stores turn-by-turn speaker + text from the input/output transcription events.
4. Wire `agent-server` to write the session record when a session ends.
5. Basic voice screen states (idle / listening / agent-speaking) using the glass-orb direction — functional, not fully polished yet.

**Exit criteria:** A real 10-minute mixed Hinglish rant is saved cleanly with an accurate transcript, and the conversation feels natural rather than scripted.

**Out of scope:** dashboard, extraction.

**Report back:** a sample saved transcript and the finalized schema before starting M2.

---

## M2 — Dashboard Shell

**Goal:** Get sessions visible on the web before building extraction on top.

**Tasks:**
1. Scaffold `/apps/dashboard` (Next.js). Set up shared design tokens (Inter typography, neutral base + one accent color, glass restricted to modals/overlays).
2. Auth — simplest viable for single-user MVP (magic link or basic email/password); note it can be hardened later (M8).
3. Session list view: date, duration, detected language, short excerpt.
4. Session detail view: full transcript, plus a plain summary (fine to generate this via a single ad-hoc Gemini text call for now — the real extraction pipeline comes in M3).
5. Show both the original-language transcript and an English gloss on the detail view (translate on demand via Gemini text API — doesn't need to block this milestone).

**Exit criteria:** Talk on the phone, see the session appear on the dashboard within seconds of ending, in both original language and English gloss.

**Out of scope:** editing, extraction sections.

**Report back:** screenshot or description of the working flow before starting M3.

---

## M3 — Extraction Pipeline v1

**Goal:** Turn messy transcripts into structured, categorized records. This is the core intelligence of the product — budget the most time here.

**Tasks:**
1. Set up LangGraph in `agent-server`, triggered async when a session ends.
2. **Segmenter node** — splits the transcript into intent-tagged chunks (task / deadline / reminder / idea / mood / noise).
3. **Parallel extractor nodes** — TaskExtractor, DeadlineExtractor, ReminderExtractor, IdeaExtractor, MoodExtractor. Each is a Gemini text call with a structured JSON output schema. All extractors must accept Hindi/Hinglish/English input but always output English fields.
4. **Temporal normalizer** — resolves relative dates ("next Friday," "in two weeks") against the session's `started_at` timestamp and the user's `timezone`.
5. **Resolver** — for v1, only dedupe *within* the same session (cross-session dedupe is M6).
6. **Writer node** — persists to `tasks`, `deadlines`, `reminders`, `ideas`, `mood_entries` tables. Each row: `session_id` FK, `confidence_score`, `needs_review boolean`, `created_at`.
7. Low-confidence extractions get `needs_review = true` instead of being silently committed as-is.

**Exit criteria:** Feed it a real 10-minute multi-topic rant — correct, well-categorized records land in the right tables with reasonable accuracy, and low-confidence items are flagged.

**Out of scope:** dashboard UI for these tables (M4), reminders actually firing (M5).

**Report back:** a sample extraction output (raw JSON is fine) before starting M4.

---

## M4 — Dashboard Sections + Trust Layer

**Goal:** Make the sorted output visible and editable, so the system is actually trustworthy to rely on.

**Tasks:**
1. Build out Tasks / Deadlines / Reminders / Ideas / Feelings sections — filterable, sortable list views.
2. Session detail view shows "this session produced: 3 tasks, 1 deadline, 1 mood entry" with links to each record.
3. `needs_review` items are visually flagged and surfaced in a dedicated review queue.
4. Full CRUD on every extracted record type — edit, delete, mark complete.

**Exit criteria:** You genuinely start using the dashboard instead of a notes app for a few real days.

**Out of scope:** reminders don't push yet (M5), no cross-session merging yet (M6).

**Report back:** confirmation you've used it for a few days before starting M5.

---

## M5 — Reminders (push-only)

**Goal:** Close the loop on the one feature with real consequences if it silently fails.

**Tasks:**
1. Worker (cron or polling loop, ~60s interval) querying `reminders WHERE remind_at <= now AND status = 'pending'`.
2. Expo Push / FCM integration — register device push token on first mobile app launch.
3. Notification shows the reminder text; since the mobile app is voice-only by design, tapping the notification opens the dashboard (web) rather than an in-app list — keep the mobile app scope from creeping here.
4. Snooze / complete / dismiss actions, available from the dashboard at minimum (notification action buttons are a nice-to-have, not required).

**Exit criteria:** Set a reminder by voice, get a real push notification at the right time, reliably, for a full week.

**Out of scope:** cross-session dedupe, custom reminder rules (M7).

**Report back:** confirmation reminders fired reliably for a week before starting M6.

---

## M6 — Cross-Session Intelligence

**Goal:** Make it feel like it remembers you instead of treating every session as isolated.

**Tasks:**
1. Enable the `pgvector` extension on Postgres.
2. Generate embeddings (Gemini embedding model) for tasks/ideas on write.
3. Before the writer commits a new task/idea, semantic-search the user's existing open items; on high similarity, merge/update the existing record (`mention_count++`, `last_mentioned_at`) instead of creating a duplicate.
4. Surface merges transparently in the dashboard ("updated based on your session on [date]," not a silent overwrite).

**Exit criteria:** Mention the same task in two different rants days apart — dashboard shows one updated task, not two.

**Report back:** a real example of a successful merge before starting M7.

---

## M7 — Settings & Flexibility

**Goal:** Everything configurable — this was an explicit requirement, give it real attention, not a stub.

**Tasks:**
1. Per-category notification toggles (tasks / deadlines / reminders / ideas / mood).
2. Quiet hours setting (no push during a defined window).
3. Manual reminder creation/editing directly in the dashboard, independent of voice — including recurring reminders (daily/weekly/custom).
4. Custom categories/tags beyond the default five.
5. Editable timezone setting (already exists as a field from M3 — this milestone exposes it in settings UI).

**Exit criteria:** You can fully manage notification behavior and reminders without touching voice at all.

**Report back:** confirmation before starting M8.

---

## M8 — Polish & Hardening

**Goal:** Durable enough to actually rely on daily. Last milestone in this build plan.

**Tasks:**
1. Session reconnection handling on dropped WebSocket — retry logic, don't lose partial transcript.
2. Auth hardening.
3. Latency/cost review on Gemini Live + extraction calls — trim redundant calls, tune prompts.
4. Onboarding flow (mic permission, quick explainer, first-session prompt) and empty states across dashboard sections.
5. **Distress-response path** — if a session's mood extraction or content suggests real emotional distress, the app must not attempt clinical diagnosis or advice. At minimum: a gentle, non-alarming note in the mood section pointing toward general support resources, never framed as a diagnosis. Design this properly — it's a real responsibility, not a checkbox.

**Exit criteria:** Comfortable relying on it daily for a full week straight.

---

**End of build plan.** No avatar milestone in this version — that's deferred and out of scope until explicitly revisited.