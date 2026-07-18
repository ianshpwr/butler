import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";
import { decryptTranscript } from "@/lib/crypto";
import { DEFAULT_USER_ID } from "@/lib/settings";

export const dynamic = "force-dynamic";

// Everything the app knows, in one JSON file. Transcripts are decrypted for
// the export — this is the user taking their own data out.
export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const [sessions, tasks, events, reminders, ideas, moods, settings] = await Promise.all([
    pool.query(
      `SELECT id, started_at, ended_at, transcript, primary_language, timezone, status,
              extraction_status, deleted_at FROM sessions WHERE user_id = $1 ORDER BY started_at`,
      [DEFAULT_USER_ID]
    ),
    pool.query(`SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at`, [DEFAULT_USER_ID]),
    pool.query(`SELECT * FROM deadlines WHERE user_id = $1 ORDER BY created_at`, [DEFAULT_USER_ID]),
    pool.query(`SELECT * FROM reminders WHERE user_id = $1 ORDER BY created_at`, [DEFAULT_USER_ID]),
    pool.query(`SELECT * FROM ideas WHERE user_id = $1 ORDER BY created_at`, [DEFAULT_USER_ID]),
    pool.query(`SELECT * FROM mood_entries WHERE user_id = $1 ORDER BY created_at`, [DEFAULT_USER_ID]),
    pool.query(`SELECT * FROM user_settings WHERE user_id = $1`, [DEFAULT_USER_ID]),
  ]);

  const stripEmbedding = (row: Record<string, unknown>) => {
    const { embedding, ...rest } = row;
    void embedding;
    return rest;
  };

  const data = {
    exported_at: new Date().toISOString(),
    format: "voice-journal-export-v1",
    sessions: sessions.rows.map((s) => {
      let transcript: unknown = [];
      try {
        transcript = decryptTranscript(s.transcript);
      } catch {
        transcript = { error: "could not decrypt" };
      }
      return { ...s, transcript };
    }),
    tasks: tasks.rows.map(stripEmbedding),
    events: events.rows.map(stripEmbedding),
    reminders: reminders.rows,
    ideas: ideas.rows.map(stripEmbedding),
    mood_entries: moods.rows,
    settings: settings.rows[0] ?? null,
  };

  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="voice-journal-export-${
        new Date().toISOString().slice(0, 10)
      }.json"`,
    },
  });
}
