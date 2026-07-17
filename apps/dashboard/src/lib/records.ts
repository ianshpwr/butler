import { pool } from "@/lib/db";

export type RecordKind = "tasks" | "deadlines" | "reminders" | "ideas" | "mood_entries";

export const KIND_CONFIG: Record<
  RecordKind,
  { table: string; label: string; primaryCol: string; secondaryCol: string; dateCol: string | null; hasStatus: boolean; hasMentions: boolean }
> = {
  tasks: { table: "tasks", label: "Tasks", primaryCol: "title", secondaryCol: "context", dateCol: "due_at", hasStatus: true, hasMentions: true },
  deadlines: { table: "deadlines", label: "Deadlines", primaryCol: "title", secondaryCol: "context", dateCol: "due_at", hasStatus: true, hasMentions: false },
  reminders: { table: "reminders", label: "Reminders", primaryCol: "title", secondaryCol: "context", dateCol: "remind_at", hasStatus: true, hasMentions: false },
  ideas: { table: "ideas", label: "Ideas", primaryCol: "title", secondaryCol: "context", dateCol: null, hasStatus: false, hasMentions: true },
  mood_entries: { table: "mood_entries", label: "Feelings", primaryCol: "mood", secondaryCol: "context", dateCol: null, hasStatus: false, hasMentions: false },
};

export type RecordRow = {
  id: string;
  session_id: string | null;
  title: string;
  details: string | null;
  source_quote: string | null;
  due_at?: string | null;
  remind_at?: string | null;
  status?: string;
  confidence_score: number;
  needs_review: boolean;
  created_at: string;
  mention_count?: number;
  last_mentioned_at?: string;
  tags: string[];
};

export async function listRecords(
  kind: RecordKind,
  opts: { needsReviewOnly?: boolean; sessionId?: string } = {}
): Promise<RecordRow[]> {
  const cfg = KIND_CONFIG[kind];
  const dateSelect = cfg.dateCol ? `${cfg.dateCol},` : "";
  const statusSelect = cfg.hasStatus ? "status," : "";
  const mentionSelect = cfg.hasMentions ? "mention_count, last_mentioned_at," : "";
  let query = `SELECT id, source_session_id as session_id, ${cfg.primaryCol} as title, ${cfg.secondaryCol} as details, source_quote, ${dateSelect} ${statusSelect} ${mentionSelect} tags, confidence_score, needs_review, created_at FROM ${cfg.table}`;
  const params: unknown[] = [];
  const conditions: string[] = ["deleted_at IS NULL"];
  if (opts.needsReviewOnly) {
    conditions.push("needs_review = true");
  }
  if (opts.sessionId) {
    params.push(opts.sessionId);
    conditions.push(`source_session_id = $${params.length}`);
  }
  if (conditions.length > 0) {
    query += " WHERE " + conditions.join(" AND ");
  }
  query += ` ORDER BY ${cfg.dateCol ?? "created_at"} ${cfg.dateCol ? "ASC NULLS LAST" : "DESC"}`;
  const { rows } = await pool.query(query, params);
  return rows;
}

export async function listAllNeedsReview(): Promise<
  { kind: RecordKind; row: RecordRow }[]
> {
  const all: { kind: RecordKind; row: RecordRow }[] = [];
  for (const kind of Object.keys(KIND_CONFIG) as RecordKind[]) {
    const rows = await listRecords(kind, { needsReviewOnly: true });
    for (const row of rows) all.push({ kind, row });
  }
  return all.sort((a, b) => (a.row.created_at < b.row.created_at ? 1 : -1));
}

export async function getRecordCountsForSession(
  sessionId: string
): Promise<Record<RecordKind, number>> {
  const counts = {} as Record<RecordKind, number>;
  for (const kind of Object.keys(KIND_CONFIG) as RecordKind[]) {
    const cfg = KIND_CONFIG[kind];
    const { rows } = await pool.query(
      `SELECT count(*) FROM ${cfg.table} WHERE source_session_id = $1 AND deleted_at IS NULL`,
      [sessionId]
    );
    counts[kind] = parseInt(rows[0].count, 10);
  }
  return counts;
}

// Patchable columns per kind. "title"/"details" are logical names mapped to
// the kind's primary/secondary column; everything else is a real column.
const PATCHABLE: Record<RecordKind, Set<string>> = {
  tasks: new Set([
    "title", "details", "status", "needs_review", "tags",
    "project", "priority", "effort", "due_at", "remind_at", "blocked_by",
  ]),
  deadlines: new Set(["title", "details", "status", "needs_review", "tags", "due_at"]),
  reminders: new Set(["title", "details", "status", "needs_review", "tags", "remind_at", "notified_at"]),
  ideas: new Set(["title", "details", "needs_review", "tags"]),
  mood_entries: new Set(["title", "details", "needs_review", "tags"]),
};

export async function updateRecord(
  kind: RecordKind,
  id: string,
  patch: Record<string, unknown>
) {
  const cfg = KIND_CONFIG[kind];
  const sets: string[] = [];
  const params: unknown[] = [];
  let i = 1;

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || !PATCHABLE[kind].has(key)) continue;
    const col = key === "title" ? cfg.primaryCol : key === "details" ? cfg.secondaryCol : key;
    sets.push(`${col} = $${i++}`);
    params.push(value);
  }
  if (sets.length === 0) return;

  sets.push("updated_at = now()");
  params.push(id);
  await pool.query(`UPDATE ${cfg.table} SET ${sets.join(", ")} WHERE id = $${i}`, params);
}

// Soft delete: nothing is ever unrecoverable.
export async function deleteRecord(kind: RecordKind, id: string) {
  const cfg = KIND_CONFIG[kind];
  await pool.query(`UPDATE ${cfg.table} SET deleted_at = now() WHERE id = $1`, [id]);
}
