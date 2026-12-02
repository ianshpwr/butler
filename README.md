# Voice Journal

Talk about whatever's on your mind. It gets transcribed, sorted into tasks,
deadlines, ideas and moods, and shows up in a dashboard that answers "what do I
do now?" — not "here is everything you ever said."

You can talk from three places. They all speak to the same backend and produce
the same records:

| Surface | What it is | Where |
|---|---|---|
| **Mobile app** | Expo / React Native, voice-only | `apps/mobile` |
| **Web** | `/talk` page in the dashboard | `apps/dashboard` |
| **Chrome extension** | Thin launcher that opens `/talk` in a popup | `apps/extension` |

All intelligence lives server-side in `apps/agent-server` (FastAPI): the Gemini
Live relay, the LangGraph extraction pipeline, and the reminders worker. No
client ever talks to Gemini or Postgres directly.

See [`prd.md`](prd.md) for the product plan and [`PRIVACY.md`](PRIVACY.md) for
exactly what is sent where and what is retained.

---


## Download

```bash
git clone https://github.com/ianshpwr/butler.git
cd butler
```

No git? On GitHub click **Code → Download ZIP**, unzip it, and open a terminal in the folder.

## Run it (web dashboard + backend)

You need three things first (all have free tiers):

| Need | Get it |
|---|---|
| Python 3.12+ (built and tested on 3.14) and Node 20+ | [python.org](https://python.org), [nodejs.org](https://nodejs.org) |
| A Postgres database with pgvector | Create a project at [neon.tech](https://neon.tech), copy its connection string |
| A Gemini API key | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |

**Step 1 — backend** (terminal 1)

```bash
cd apps/agent-server
cp ../../.env.example .env        # then edit .env: GEMINI_API_KEY, DATABASE_URL, TRANSCRIPT_ENC_KEY
python3 -m venv .venv
./.venv/bin/python -m pip install -r requirements.txt
./.venv/bin/python -m uvicorn main:app --port 8000
```

Generate the encryption key with `openssl rand -base64 32`. Check it:
`curl localhost:8000/health` → `{"status":"ok","db":"ok"}`. Tables are created
automatically on first start.

**Step 2 — dashboard** (terminal 2)

```bash
cd apps/dashboard
# create .env.local with the variables below
npm install
node scripts/seed-user.mjs you@example.com    # prints your login password
npm run dev
```

`apps/dashboard/.env.local`:

```ini
GEMINI_API_KEY=...                # same key
DATABASE_URL=...                  # same database
TRANSCRIPT_ENC_KEY=...            # byte-identical to the backend's
AUTH_SECRET=...                   # openssl rand -base64 32
AUTH_TRUST_HOST=true
NEXTAUTH_URL=http://localhost:3000
AGENT_SERVER_URL=http://localhost:8000
NEXT_PUBLIC_AGENT_SERVER_WS_URL=ws://localhost:8000/ws/session
```

**Step 3 — use it.** Open <http://localhost:3000>, sign in with the email and
password from step 2, click **Talk**, allow the microphone and start speaking.
Your session shows up under **Sessions**, and its tasks, ideas and moods are
sorted into the other views within seconds of tapping **Done**.

Stop either server with <kbd>Ctrl+C</kbd>.

### Add the Chrome extension (optional)

`chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick
the `apps/extension` folder. Press <kbd>⌘⇧Y</kbd> / <kbd>Ctrl+Shift+Y</kbd> in
Chrome to open the talk popup.

### Install on an Android phone (optional)

See [From the phone](#from-the-phone). Short version: set the URLs in
`apps/mobile/.env`, then `eas build -p android --profile preview` and install
the APK from the link EAS gives you. The phone must be able to reach your
backend, so use your LAN IP, a tunnel, or a deployed server — not `localhost`.

---

## 1. Configure secrets

Two env files, both gitignored. Copy [`.env.example`](.env.example) for the
full list.

**`apps/agent-server/.env`**

```ini
GEMINI_API_KEY=...
DATABASE_URL=postgresql://...
TRANSCRIPT_ENC_KEY=...   # openssl rand -base64 32
```

**`apps/dashboard/.env.local`**

```ini
GEMINI_API_KEY=...
DATABASE_URL=postgresql://...     # same database
AUTH_SECRET=...                   # openssl rand -base64 32
TRANSCRIPT_ENC_KEY=...            # MUST be byte-identical to the agent-server's
```

> **`TRANSCRIPT_ENC_KEY` must match in both files.** Transcripts are encrypted
> at rest with AES-256-GCM; the agent-server writes them and the dashboard
> reads them. A mismatch means the dashboard cannot decrypt anything. If it's
> unset entirely, transcripts are stored in plaintext and the server logs a
> loud warning.

Optional:

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `AGENT_SERVER_URL` | dashboard | `http://localhost:8000` | Server-side calls (e.g. re-run extraction) |
| `NEXT_PUBLIC_AGENT_SERVER_WS_URL` | dashboard | `ws://<host>:8000/ws/session` | WebSocket the `/talk` page connects to |
| `DASHBOARD_URL` | agent-server | `http://localhost:3000` | Where reminder notifications point |
| `SENTRY_DSN` | agent-server | off | Error reporting (no PII, no request bodies) |
| `LOG_FORMAT` | agent-server | human | Set to `json` for structured logs |

---

## 2. Start the backend

```bash
cd apps/agent-server
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt
./.venv/bin/python -m uvicorn main:app --port 8000
```

Migrations in `migrations/*.sql` run **automatically on boot**, in filename
order, tracked in a `_migrations` table. There is no separate migrate command —
just start the server.

Check it: `curl localhost:8000/health` → `{"status":"ok","db":"ok"}`

The reminders push worker starts with the server and polls every 60s.

## 3. Start the dashboard

```bash
cd apps/dashboard
npm install
node scripts/seed-user.mjs you@example.com   # prints a generated password
npm run dev                                  # or: npm run build && npm start
```

Open <http://localhost:3000> and sign in.

---

## Talking to it

### From the web

Go to **`/talk`** (or click **Talk** in the sidebar). Tap the orb and speak;
tap **Done** to finish. The agent gives a short spoken recap before saying
goodbye, then you get a brief "sorting" beat while extraction runs.

The socket pre-warms when the page loads, so the first tap is instant. The orb
reacts to your voice on mic input, not on the model's response. Barge-in works
— interrupt the agent and it stops mid-word.

### From the Chrome extension

```
chrome://extensions → Developer mode → Load unpacked → apps/extension
```

Click the toolbar icon (or press <kbd>⌘⇧Y</kbd> / <kbd>Ctrl+Shift+Y</kbd>) and
`/talk` opens in a 460×720 popup window. Clicking again focuses the existing
window instead of opening another.

Defaults to `http://localhost:3000/talk`; change it in the extension's
**Options** page if your dashboard runs elsewhere.

Two things to know: the shortcut **only fires while Chrome is focused** —
`chrome.commands` cannot register an OS-wide hotkey. And you must be signed in;
if you aren't, the popup shows the login page and returns you to `/talk`
afterwards. See [`apps/extension/README.md`](apps/extension/README.md) for why
it's a popup window rather than the side panel.

### From the phone

```bash
cd apps/mobile
cp .env.example .env        # then set the three EXPO_PUBLIC_* URLs
npm install
npx expo start --dev-client
```

**This needs a development build, not Expo Go** — it depends on a native audio
module (`@speechmatics/expo-two-way-audio`) with a `patch-package` patch.

To get an installable Android APK (no Play Store needed):

```bash
npm install -g eas-cli && eas login
cd apps/mobile
eas build --platform android --profile preview       # standalone APK, share the link
# or --profile development for a dev-client build
```

Push notifications need your own Firebase config: download `google-services.json`
for package `com.voicejournal.app` from the Firebase console and save it as
`apps/mobile/google-services.json` (gitignored; see the `.example` file).

A phone can't reach your machine's `localhost`, so the `EXPO_PUBLIC_*` URLs must
be your LAN IP (same Wi-Fi), a tunnel (ngrok), or a deployed server. They're
baked into the app at build time.

---

## How the voice agent behaves

**It waits for you.** Gemini's default cuts in after under a second of silence,
which is why it talks over you while you're thinking. The server waits longer
before deciding you're finished (and the prompt tells it that pauses and "umm"
are not the end of your turn). Measured against the real API, the default
1.2 s window rides out a 1 s thinking pause and the reply starts about 2.3 s
after you stop.

Trade-off — pick a window in `apps/agent-server/.env`:

| `VOICE_PATIENCE` | Waits | Reply starts after you stop | Good for |
|---|---|---|---|
| `quick` | 0.8 s | ~2.0 s | short, snappy back-and-forth (may cut in on pauses) |
| `balanced` (default) | 1.2 s | ~2.3 s | normal rambling |
| `patient` | 1.5 s | ~2.7 s | slow, reflective talking |

**It changes tone when you ask.** No buttons — just say it, in English or
Hinglish, any time during the conversation:

| Say | You get |
|---|---|
| "pamper me" / "be lovey-dovey" | soft, slow, doting, sweet pet names |
| "motivate me" / "hype me up" | upbeat coach |
| "calm me down" | slow, soothing, grounding |
| "be strict with me" | direct, firm tough love |
| "make me laugh" | playful, witty |
| "be professional" / "be brief" | concise and neutral |
| "go back to normal" | the default warm listener |

Anything free-form works too ("talk like a wise grandma", "speak slower").
Style requests are never saved as tasks or moods.

### Testing the voice behaviour

```bash
cd apps/agent-server
./.venv/bin/python test_voice_behavior.py            # all 8 checks
./.venv/bin/python test_voice_behavior.py pamper     # one by name
```

Speaks synthesised audio (macOS `say`) to the real Gemini Live API and checks:
no cutting in during 0.8 s / 1.0 s / Hinglish pauses, reply within the latency
budget, short replies, tone switching by voice (pamper → strict → normal),
motivate, and barge-in. Costs a few cents; needs `GEMINI_API_KEY`.

---

## The dashboard

| View | What it's for |
|---|---|
| **Today** | Landing page. Overdue, due today, top 3 suggested next. Nothing else. |
| **Tasks** | Full list, grouped by project / priority / due date / session — switchable |
| **Timeline** | Month calendar plus a day-by-day agenda of everything dated |
| **Ideas** | Searchable board. No dates, no pressure. |
| **Feelings** | Moods over time and recurring themes, in your own words |
| **This week** | Gentle weekly reflection: what you talked about, finished, what keeps coming up |
| **Sessions** | Every rant, its transcript, and what it produced |
| **Review** | Low-confidence extractions, batch-approvable |
| **Settings** | Notifications, quiet hours, timezone, tags, export & delete |

Every extracted record shows the **exact transcript line it came from**, linking
back to its session — expand any item and ask "why is this here?" Everything is
editable, and deletes are soft.

---

## Operating it

**Your data.** Settings → *Download export* gives you one JSON file with
everything, transcripts decrypted. *Delete everything* permanently erases it all
behind a typed confirmation — the one deliberate exception to soft deletes.

**Re-running extraction.** The transcript is the source of truth; extraction is
a derived layer you can re-run. If it fails, the session is saved with
`extraction_status='failed'` and the session page offers a retry — a session is
never silently dropped.

```bash
curl -X POST localhost:8000/api/sessions/<session-id>/extract
```

Prior records from that session are soft-deleted first, so re-runs don't duplicate.

**Cost.** Every session logs its extraction token usage and estimated cost, and
stores it on the session row (`extraction_cost_usd`). Typically well under a
cent per session.

**Encrypting older transcripts.** If you adopted `TRANSCRIPT_ENC_KEY` after
already recording sessions:

```bash
cd apps/agent-server && ./.venv/bin/python scripts/encrypt_existing_transcripts.py
```

Safe to re-run; already-encrypted rows are skipped.

---

## Testing

### Extraction evals — run these after any prompt change

Five hand-written messy Hinglish transcripts with expected outputs. This is
permanent infrastructure, not a one-off: **every change to the extraction
prompts should be re-run against it.**

```bash
cd apps/agent-server
./.venv/bin/python eval/run_eval.py            # all cases
./.venv/bin/python eval/run_eval.py case03     # one case
```

It reports per-category precision/recall/F1, per-field attribute accuracy, and
trap violations (venting that became a task, walked-back items, over-splitting).
Raw model output lands in `eval/results/` for inspection. Add a new case in
`eval/cases/` whenever a real session surfaces a failure.

### Other checks

```bash
./.venv/bin/python test_extraction.py     # full pipeline against a sample rant, writes to the DB
./.venv/bin/python test_relay.py <wav>    # Gemini Live relay, standalone
./.venv/bin/python test_dedupe.py         # cross-session semantic dedupe
```

---

## Troubleshooting

**Login succeeds but the page doesn't change / dev server prints a Turbopack
"Next.js package not found" panic.** A stale build cache. Stop the dashboard,
run `rm -rf apps/dashboard/.next`, and start it again.

**Port 3000 is already in use.** Run `npm run dev -- -p 3001` and set
`NEXTAUTH_URL=http://localhost:3001` in `.env.local` to match.

**Dashboard shows empty transcripts.** `TRANSCRIPT_ENC_KEY` doesn't match the
agent-server's, or is missing. The decrypt failure is logged server-side.

**Voice sessions fail with `1011 ... exceeded your current quota`.** The Gemini
Live API limits concurrent sessions and requests on free keys. Close other tabs
or scripts using the same key, wait a minute, or enable billing on the key.

**`/talk` never connects.** The page needs `ws://` or `wss://` reachable from
the browser. An HTTPS dashboard **cannot** connect to a `ws://` agent-server —
browsers block the mixed content. Serve the agent-server over TLS and set
`NEXT_PUBLIC_AGENT_SERVER_WS_URL` to a `wss://` URL. Note it's baked in at build
time, so rebuild after changing it.

**Mic works in a tab but not the extension popup.** Permission is per-origin, so
granting it once on `localhost:3000` covers both. If a prompt was dismissed
rather than answered, `getUserMedia` stays pending forever — the page says so
after a moment and lets you back out and retry.

**Reminders don't fire.** The device push token registers on mobile app launch;
without a registered token the worker logs that reminders were due but no tokens
exist. Also check quiet hours and per-category toggles in Settings.

**Automated browser tests hear silence.** Two Chrome quirks, both real:
headless Chromium has no audio input at all (`getUserMedia` rejects
`NotSupportedError`), so audio tests must run headed; and
`--use-file-for-fake-audio-capture` **loops** by default, producing unbroken
speech that Gemini's VAD never closes a turn on — append `%noloop`.
