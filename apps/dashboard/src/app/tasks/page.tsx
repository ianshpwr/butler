import Link from "next/link";
import { Shell } from "@/components/Shell";
import { TaskItem } from "@/components/TaskItem";
import { listTasks, groupTasks } from "@/lib/tasks";
import { getSettings } from "@/lib/settings";
import { pool } from "@/lib/db";
import { fmtDay } from "@/lib/dates";

export const dynamic = "force-dynamic";

const AXES = [
  { key: "project", label: "Project" },
  { key: "priority", label: "Priority" },
  { key: "due", label: "Due date" },
  { key: "session", label: "Session" },
] as const;

type Axis = (typeof AXES)[number]["key"];

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; done?: string }>;
}) {
  const sp = await searchParams;
  const axis: Axis = (AXES.some((a) => a.key === sp.group) ? sp.group : "project") as Axis;
  const showDone = sp.done === "1";

  const settings = await getSettings();
  const tz = settings.timezone;
  const tasks = await listTasks({ includeDone: showDone });
  const groups = groupTasks(tasks, axis, tz);

  // Human labels for the session axis, and known projects for the editor.
  const sessionLabels = new Map<string, string>();
  if (axis === "session") {
    const { rows } = await pool.query(`SELECT id, started_at FROM sessions`);
    for (const r of rows) sessionLabels.set(r.id, `Session · ${fmtDay(r.started_at, tz)}`);
  }
  const projects = [...new Set(tasks.map((t) => t.project).filter((p): p is string => !!p))].sort();

  const qs = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { group: axis === "project" ? undefined : axis, done: showDone ? "1" : undefined, ...over };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/tasks?${s}` : "/tasks";
  };

  return (
    <Shell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-semibold tracking-tight">Tasks</h1>
          <p className="text-sm text-neutral-500">
            {tasks.filter((t) => t.status !== "done").length} open
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex rounded-lg border border-neutral-200 bg-white p-0.5 text-xs">
            {AXES.map((a) => (
              <Link
                key={a.key}
                href={qs({ group: a.key === "project" ? undefined : a.key })}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  axis === a.key
                    ? "bg-neutral-900 font-medium text-white"
                    : "text-neutral-500 hover:text-neutral-900"
                }`}
              >
                {a.label}
              </Link>
            ))}
          </div>
          <Link
            href={qs({ done: showDone ? undefined : "1" })}
            className="text-xs text-neutral-400 hover:text-neutral-700"
          >
            {showDone ? "Hide done" : "Show done"}
          </Link>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-neutral-500">Nothing on your plate. Enjoy it.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.key}>
              <h2 className="mb-2 flex items-baseline gap-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                {axis === "session" ? (
                  g.key === "manual" ? (
                    g.label
                  ) : (
                    <Link href={`/sessions/${g.key}`} className="hover:text-indigo-600">
                      {sessionLabels.get(g.key) ?? g.label}
                    </Link>
                  )
                ) : (
                  g.label
                )}
                <span className="font-normal normal-case text-neutral-300">{g.tasks.length}</span>
              </h2>
              <ul className="space-y-2">
                {g.tasks.map((t) => (
                  <TaskItem
                    key={t.id}
                    task={t}
                    tz={tz}
                    projects={projects}
                    hideProject={axis === "project"}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Shell>
  );
}
