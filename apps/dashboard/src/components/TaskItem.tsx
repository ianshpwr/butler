"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { TaskRow } from "@/lib/tasks";
import { SourceQuote } from "@/components/SourceQuote";
import { relativeDay, fmtTime, dayKey } from "@/lib/dates";

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function TaskItem({
  task,
  tz,
  projects = [],
  hideProject = false,
}: {
  task: TaskRow;
  tz: string;
  projects?: string[];
  hideProject?: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({
    title: task.title,
    context: task.context ?? "",
    project: task.project ?? "",
    priority: task.priority,
    effort: task.effort,
    due: toLocalInput(task.due_at),
    blocked_by: task.blocked_by ?? "",
  });

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    await fetch(`/api/records/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    router.refresh();
  }

  async function toggleDone(e: React.MouseEvent) {
    e.stopPropagation();
    await patch({ status: task.status === "done" ? "todo" : "done" });
  }

  async function remove() {
    if (!confirm("Delete this task?")) return;
    setBusy(true);
    await fetch(`/api/records/tasks/${task.id}`, { method: "DELETE" });
    setBusy(false);
    router.refresh();
  }

  async function saveEdit() {
    await patch({
      title: draft.title,
      details: draft.context,
      project: draft.project.trim() || null,
      priority: draft.priority,
      effort: draft.effort,
      due_at: draft.due ? new Date(draft.due).toISOString() : null,
      blocked_by: draft.blocked_by.trim() || null,
    });
    setEditing(false);
  }

  const done = task.status === "done";
  // Captured once per mount: keeps render pure (Date.now() is not).
  const [now] = useState(() => Date.now());
  const overdue =
    !done &&
    task.due_at != null &&
    new Date(task.due_at).getTime() < now &&
    dayKey(task.due_at, tz) !== dayKey(new Date(now), tz);

  const input =
    "w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-400 focus:outline-none";

  return (
    <li
      className={`rounded-xl border bg-white transition-colors ${
        task.needs_review ? "border-amber-200" : "border-neutral-200"
      } ${busy ? "opacity-60" : ""}`}
    >
      {editing ? (
        <div className="space-y-2.5 p-4">
          <input
            className={input}
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            placeholder="Title"
          />
          <textarea
            className={input}
            rows={2}
            value={draft.context}
            onChange={(e) => setDraft({ ...draft, context: e.target.value })}
            placeholder="Context"
          />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] text-neutral-400">Project</label>
              <input
                className={input}
                list="project-options"
                value={draft.project}
                onChange={(e) => setDraft({ ...draft, project: e.target.value })}
                placeholder="none"
              />
              <datalist id="project-options">
                {projects.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-neutral-400">Priority</label>
              <select
                className={input}
                value={draft.priority}
                onChange={(e) =>
                  setDraft({ ...draft, priority: e.target.value as TaskRow["priority"] })
                }
              >
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-neutral-400">Effort</label>
              <select
                className={input}
                value={draft.effort}
                onChange={(e) =>
                  setDraft({ ...draft, effort: e.target.value as TaskRow["effort"] })
                }
              >
                <option value="quick">quick</option>
                <option value="medium">medium</option>
                <option value="deep">deep</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-neutral-400">Due</label>
              <input
                type="datetime-local"
                className={input}
                value={draft.due}
                onChange={(e) => setDraft({ ...draft, due: e.target.value })}
              />
            </div>
          </div>
          <input
            className={input}
            value={draft.blocked_by}
            onChange={(e) => setDraft({ ...draft, blocked_by: e.target.value })}
            placeholder="Blocked by (e.g. waiting on advisor reply)"
          />
          <div className="flex gap-2 pt-1">
            <button
              onClick={saveEdit}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              Save
            </button>
            <button
              onClick={() => setEditing(false)}
              className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs text-neutral-600 hover:border-neutral-300"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="cursor-pointer p-3.5" onClick={() => setExpanded((v) => !v)}>
          <div className="flex items-start gap-3">
            <button
              onClick={toggleDone}
              aria-label={done ? "Mark not done" : "Mark done"}
              className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
                done
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-neutral-300 hover:border-indigo-400"
              }`}
            >
              {done && (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M1.5 5.5L4 8L8.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={`text-sm font-medium ${
                    done ? "text-neutral-400 line-through" : "text-neutral-900"
                  }`}
                >
                  {task.title}
                </span>
                {task.needs_review && (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="Needs review" />
                )}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                {task.project && !hideProject && (
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600">
                    {task.project}
                  </span>
                )}
                {task.priority === "high" && !done && (
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                    high
                  </span>
                )}
                {task.priority === "low" && (
                  <span className="rounded-full border border-neutral-200 px-2 py-0.5 text-neutral-400">
                    low
                  </span>
                )}
                {task.effort !== "medium" && (
                  <span className="text-neutral-400">{task.effort === "quick" ? "~30 min" : "deep work"}</span>
                )}
                {task.status === "blocked" && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                    blocked
                  </span>
                )}
                {task.status === "doing" && (
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                    doing
                  </span>
                )}
                {task.due_at && (
                  <span className={overdue ? "font-medium text-rose-600" : "text-neutral-500"}>
                    {overdue ? "overdue · " : ""}
                    {relativeDay(task.due_at, tz)}
                  </span>
                )}
                {task.remind_at && !done && (
                  <span className="text-neutral-400" title={fmtTime(task.remind_at, tz)}>
                    reminder {relativeDay(task.remind_at, tz).toLowerCase()}
                  </span>
                )}
                {task.mention_count > 1 && (
                  <span className="text-neutral-400">mentioned {task.mention_count}×</span>
                )}
              </div>

              {expanded && (
                <div onClick={(e) => e.stopPropagation()}>
                  {task.context && (
                    <p className="mt-2 text-sm leading-relaxed text-neutral-600">{task.context}</p>
                  )}
                  {task.blocked_by && (
                    <p className="mt-2 text-sm text-amber-800">Blocked: {task.blocked_by}</p>
                  )}
                  <SourceQuote quote={task.source_quote} sessionId={task.source_session_id} />
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={task.status}
                      onChange={(e) => patch({ status: e.target.value })}
                      className="rounded-lg border border-neutral-200 px-2 py-1 text-neutral-700"
                    >
                      <option value="todo">todo</option>
                      <option value="doing">doing</option>
                      <option value="blocked">blocked</option>
                      <option value="done">done</option>
                    </select>
                    {task.needs_review && (
                      <button
                        onClick={() => patch({ needs_review: false })}
                        className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800 hover:bg-amber-100"
                      >
                        Looks right
                      </button>
                    )}
                    <button
                      onClick={() => setEditing(true)}
                      className="rounded-lg border border-neutral-200 px-2.5 py-1 text-neutral-600 hover:border-neutral-300"
                    >
                      Edit
                    </button>
                    <button
                      onClick={remove}
                      className="rounded-lg border border-neutral-200 px-2.5 py-1 text-rose-600 hover:border-rose-200"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
