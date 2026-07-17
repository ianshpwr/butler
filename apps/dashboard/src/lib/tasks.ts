import { pool } from "@/lib/db";
import { DEFAULT_USER_ID } from "@/lib/settings";

export type TaskRow = {
  id: string;
  title: string;
  context: string | null;
  source_quote: string | null;
  source_session_id: string | null;
  project: string | null;
  priority: "high" | "medium" | "low";
  effort: "quick" | "medium" | "deep";
  due_at: string | null;
  due_at_text: string | null;
  remind_at: string | null;
  status: "todo" | "doing" | "blocked" | "done";
  blocked_by: string | null;
  tags: string[];
  confidence_score: number;
  needs_review: boolean;
  mention_count: number;
  last_mentioned_at: string | null;
  created_at: string;
};

const TASK_COLS = `id, title, context, source_quote, source_session_id, project,
  priority, effort, due_at, due_at_text, remind_at, status, blocked_by, tags,
  confidence_score, needs_review, mention_count, last_mentioned_at, created_at`;

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** Active-first ordering used inside every grouping: blocked/doing/todo by
 * priority, then nearest due date, then most recently mentioned. */
export function sortTasks(tasks: TaskRow[]): TaskRow[] {
  return [...tasks].sort((a, b) => {
    const doneA = a.status === "done" ? 1 : 0;
    const doneB = b.status === "done" ? 1 : 0;
    if (doneA !== doneB) return doneA - doneB;
    const pa = PRIORITY_RANK[a.priority] ?? 1;
    const pb = PRIORITY_RANK[b.priority] ?? 1;
    if (pa !== pb) return pa - pb;
    if (a.due_at && b.due_at) return a.due_at < b.due_at ? -1 : 1;
    if (a.due_at) return -1;
    if (b.due_at) return 1;
    return (b.last_mentioned_at ?? b.created_at) < (a.last_mentioned_at ?? a.created_at) ? -1 : 1;
  });
}

export async function listTasks(opts: { includeDone?: boolean } = {}): Promise<TaskRow[]> {
  const doneFilter = opts.includeDone ? "" : "AND status != 'done'";
  const { rows } = await pool.query(
    `SELECT ${TASK_COLS} FROM tasks
     WHERE user_id = $1 AND deleted_at IS NULL ${doneFilter}
     ORDER BY created_at DESC`,
    [DEFAULT_USER_ID]
  );
  return rows;
}

export type TodayData = {
  overdue: TaskRow[];
  dueToday: TaskRow[];
  suggested: TaskRow[];
};

/** The "what do I do now?" query set. Overdue first, then due today, then up
 * to 3 suggested-next tasks (highest priority among undated open tasks). */
export async function getTodayData(tz: string): Promise<TodayData> {
  const overdueQ = pool.query(
    `SELECT ${TASK_COLS} FROM tasks
     WHERE user_id = $1 AND deleted_at IS NULL AND status != 'done'
       AND due_at IS NOT NULL AND due_at < now()
     ORDER BY due_at ASC`,
    [DEFAULT_USER_ID]
  );
  const dueTodayQ = pool.query(
    `SELECT ${TASK_COLS} FROM tasks
     WHERE user_id = $1 AND deleted_at IS NULL AND status != 'done'
       AND due_at >= now()
       AND (due_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date
     ORDER BY due_at ASC`,
    [DEFAULT_USER_ID, tz]
  );
  const suggestedQ = pool.query(
    `SELECT ${TASK_COLS} FROM tasks
     WHERE user_id = $1 AND deleted_at IS NULL AND status IN ('todo', 'doing')
       AND due_at IS NULL
     ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
              mention_count DESC, last_mentioned_at DESC NULLS LAST
     LIMIT 3`,
    [DEFAULT_USER_ID]
  );
  const [overdue, dueToday, suggested] = await Promise.all([overdueQ, dueTodayQ, suggestedQ]);
  return { overdue: overdue.rows, dueToday: dueToday.rows, suggested: suggested.rows };
}

export type TimelineItem = {
  kind: "task" | "event" | "reminder";
  id: string;
  title: string;
  context: string | null;
  source_quote: string | null;
  source_session_id: string | null;
  when: string;
  status: string;
  priority?: string;
};

/** Every dated item in [from, to): task due dates, standalone events, and
 * standalone reminders. Task-linked reminders are excluded — the task itself
 * already appears. */
export async function listTimelineItems(fromIso: string, toIso: string): Promise<TimelineItem[]> {
  const { rows } = await pool.query(
    `SELECT 'task' AS kind, id, title, context, source_quote, source_session_id,
            due_at AS "when", status, priority
       FROM tasks
      WHERE user_id = $1 AND deleted_at IS NULL AND due_at >= $2 AND due_at < $3
     UNION ALL
     SELECT 'event' AS kind, id, title, context, source_quote, source_session_id,
            due_at AS "when", status, NULL AS priority
       FROM deadlines
      WHERE user_id = $1 AND deleted_at IS NULL AND due_at >= $2 AND due_at < $3
     UNION ALL
     SELECT 'reminder' AS kind, id, title, context, source_quote, source_session_id,
            remind_at AS "when", status, NULL AS priority
       FROM reminders
      WHERE user_id = $1 AND deleted_at IS NULL AND task_id IS NULL
        AND remind_at >= $2 AND remind_at < $3
     ORDER BY "when" ASC`,
    [DEFAULT_USER_ID, fromIso, toIso]
  );
  return rows;
}

export function groupTasks(
  tasks: TaskRow[],
  axis: "project" | "priority" | "due" | "session",
  tz: string
): { label: string; key: string; tasks: TaskRow[] }[] {
  const groups = new Map<string, { label: string; tasks: TaskRow[] }>();
  const push = (key: string, label: string, t: TaskRow) => {
    if (!groups.has(key)) groups.set(key, { label, tasks: [] });
    groups.get(key)!.tasks.push(t);
  };

  for (const t of tasks) {
    if (axis === "project") {
      const p = t.project?.trim() || "no project";
      push(p, p, t);
    } else if (axis === "priority") {
      push(t.priority, t.priority, t);
    } else if (axis === "session") {
      push(t.source_session_id ?? "manual", t.source_session_id ?? "Added manually", t);
    } else {
      if (!t.due_at) {
        push("z-none", "No date", t);
      } else {
        const day = new Date(t.due_at);
        const now = new Date();
        const dayKey = day.toLocaleDateString("en-CA", { timeZone: tz });
        const todayKey = now.toLocaleDateString("en-CA", { timeZone: tz });
        if (day.getTime() < now.getTime() && dayKey !== todayKey) push("a-overdue", "Overdue", t);
        else if (dayKey === todayKey) push("b-today", "Today", t);
        else {
          const weekOut = new Date(now.getTime() + 7 * 86400_000);
          if (day <= weekOut) push("c-week", "This week", t);
          else push("d-later", "Later", t);
        }
      }
    }
  }

  const order = (key: string) => {
    if (axis === "priority") return { high: 0, medium: 1, low: 2 }[key] ?? 3;
    if (axis === "project") return key === "no project" ? 1 : 0;
    return 0;
  };

  return [...groups.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([key, g]) => ({ key, label: g.label, tasks: sortTasks(g.tasks) }));
}
