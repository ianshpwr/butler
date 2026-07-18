import { pool } from "@/lib/db";
import { decryptTranscript } from "@/lib/crypto";

export type TranscriptTurn = { role: "user" | "agent"; text: string };

export type SessionRow = {
  id: string;
  started_at: string;
  ended_at: string | null;
  transcript: TranscriptTurn[];
  primary_language: string | null;
  timezone: string | null;
  status: string;
  extraction_status: string;
  extraction_error: string | null;
};

export type SessionCounts = {
  tasks: number;
  events: number;
  reminders: number;
  ideas: number;
  moods: number;
};

export type SessionWithCounts = SessionRow & { counts: SessionCounts };

const COUNT_SELECTS = `
  (SELECT count(*)::int FROM tasks t WHERE t.source_session_id = s.id AND t.deleted_at IS NULL) AS task_count,
  (SELECT count(*)::int FROM deadlines d WHERE d.source_session_id = s.id AND d.deleted_at IS NULL) AS event_count,
  (SELECT count(*)::int FROM reminders r WHERE r.source_session_id = s.id AND r.deleted_at IS NULL AND r.task_id IS NULL) AS reminder_count,
  (SELECT count(*)::int FROM ideas i WHERE i.source_session_id = s.id AND i.deleted_at IS NULL) AS idea_count,
  (SELECT count(*)::int FROM mood_entries m WHERE m.source_session_id = s.id AND m.deleted_at IS NULL) AS mood_count`;

function withCounts(row: Record<string, unknown>): SessionWithCounts {
  const { task_count, event_count, reminder_count, idea_count, mood_count, ...rest } = row;
  let transcript: TranscriptTurn[] = [];
  try {
    transcript = decryptTranscript(rest.transcript);
  } catch (err) {
    // Never lose the page over one bad payload; surface an empty transcript.
    console.error(`Could not decrypt transcript for session ${rest.id}:`, err);
  }
  return {
    ...(rest as SessionRow),
    transcript,
    counts: {
      tasks: task_count as number,
      events: event_count as number,
      reminders: reminder_count as number,
      ideas: idea_count as number,
      moods: mood_count as number,
    },
  };
}

export async function listSessions(): Promise<SessionWithCounts[]> {
  const { rows } = await pool.query(
    `SELECT s.id, s.started_at, s.ended_at, s.transcript, s.primary_language,
            s.timezone, s.status, s.extraction_status, s.extraction_error, ${COUNT_SELECTS}
     FROM sessions s
     WHERE s.status != 'manual' AND s.deleted_at IS NULL
     ORDER BY s.started_at DESC`
  );
  return rows.map(withCounts);
}

export async function getSession(id: string): Promise<SessionWithCounts | null> {
  const { rows } = await pool.query(
    `SELECT s.id, s.started_at, s.ended_at, s.transcript, s.primary_language,
            s.timezone, s.status, s.extraction_status, s.extraction_error, ${COUNT_SELECTS}
     FROM sessions s WHERE s.id = $1`,
    [id]
  );
  return rows[0] ? withCounts(rows[0]) : null;
}

export function excerpt(transcript: TranscriptTurn[], maxLen = 100): string {
  const firstUserLine = transcript.find((t) => t.role === "user")?.text ?? "";
  return firstUserLine.length > maxLen
    ? firstUserLine.slice(0, maxLen) + "…"
    : firstUserLine;
}

export function durationLabel(started_at: string, ended_at: string | null): string {
  if (!ended_at) return "—";
  const ms = new Date(ended_at).getTime() - new Date(started_at).getTime();
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}
