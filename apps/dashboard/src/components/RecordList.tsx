"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { RecordKind, RecordRow } from "@/lib/records";
import { SourceQuote } from "@/components/SourceQuote";

const STATUS_OPTIONS: Record<string, string[]> = {
  tasks: ["todo", "doing", "blocked", "done"],
  deadlines: ["open", "completed"],
  reminders: ["pending", "done", "dismissed"],
};

export function RecordList({
  kind,
  rows,
  hasStatus,
  hasDate,
  primaryLabel,
  availableTags = [],
}: {
  kind: RecordKind;
  rows: RecordRow[];
  hasStatus: boolean;
  hasDate: boolean;
  primaryLabel: string;
  availableTags?: string[];
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDetails, setDraftDetails] = useState("");
  const [sortByDate, setSortByDate] = useState(hasDate);
  const [showCompleted, setShowCompleted] = useState(true);

  async function patch(id: string, body: Record<string, unknown>) {
    await fetch(`/api/records/${kind}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    router.refresh();
  }

  async function remove(id: string) {
    if (!confirm("Delete this item?")) return;
    await fetch(`/api/records/${kind}/${id}`, { method: "DELETE" });
    router.refresh();
  }

  async function snooze(id: string) {
    const newTime = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await patch(id, { remind_at: newTime, notified_at: null });
  }

  function startEdit(row: RecordRow) {
    setEditingId(row.id);
    setDraftTitle(row.title);
    setDraftDetails(row.details ?? "");
  }

  async function saveEdit(id: string) {
    await patch(id, { title: draftTitle, details: draftDetails });
    setEditingId(null);
  }

  let visible = rows;
  if (hasStatus && !showCompleted) {
    visible = visible.filter(
      (r) => r.status !== "completed" && r.status !== "done" && r.status !== "dismissed"
    );
  }
  if (hasDate) {
    visible = [...visible].sort((a, b) => {
      const av = a.due_at ?? a.remind_at ?? null;
      const bv = b.due_at ?? b.remind_at ?? null;
      if (sortByDate) {
        if (!av) return 1;
        if (!bv) return -1;
        return new Date(av).getTime() - new Date(bv).getTime();
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-4 text-sm text-neutral-500">
        {hasDate && (
          <button
            onClick={() => setSortByDate((v) => !v)}
            className="rounded-full border border-neutral-300 px-3 py-1 hover:border-indigo-400"
          >
            Sort: {sortByDate ? "By date" : "Newest first"}
          </button>
        )}
        {hasStatus && (
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            Show completed
          </label>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="text-sm text-neutral-500">Nothing here yet.</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((row) => {
            const when = row.due_at ?? row.remind_at ?? null;
            const isDone = row.status === "completed" || row.status === "done";
            return (
              <li
                key={row.id}
                className={`rounded-xl border bg-white p-4 ${
                  row.needs_review ? "border-amber-300 bg-amber-50" : "border-neutral-200"
                }`}
              >
                {editingId === row.id ? (
                  <div className="space-y-2">
                    <input
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-2 py-1 text-sm"
                      placeholder={primaryLabel}
                    />
                    <textarea
                      value={draftDetails}
                      onChange={(e) => setDraftDetails(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-2 py-1 text-sm"
                      placeholder="Details"
                      rows={2}
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => saveEdit(row.id)}
                        className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-neutral-300 px-3 py-1 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <p className={`text-sm font-medium ${isDone ? "text-neutral-400 line-through" : "text-neutral-900"}`}>
                        {row.title}
                      </p>
                      {row.needs_review && (
                        <span className="shrink-0 rounded-full bg-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                          Needs review
                        </span>
                      )}
                    </div>
                    {row.details && <p className="mb-2 text-sm text-neutral-600">{row.details}</p>}
                    {when && (
                      <p className="mb-2 text-xs text-neutral-500">
                        {new Date(when).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </p>
                    )}
                    {(row.source_quote || row.session_id) && (
                      <details className="mb-2">
                        <summary className="cursor-pointer list-none text-xs text-neutral-400 hover:text-neutral-600 [&::-webkit-details-marker]:hidden">
                          Why is this here?
                        </summary>
                        <SourceQuote quote={row.source_quote} sessionId={row.session_id} />
                      </details>
                    )}
                    {row.mention_count && row.mention_count > 1 && (
                      <p className="mb-2 text-xs text-indigo-600">
                        Updated based on your session on{" "}
                        {new Date(row.last_mentioned_at!).toLocaleDateString(undefined, {
                          dateStyle: "medium",
                        })}{" "}
                        · mentioned {row.mention_count}×
                      </p>
                    )}
                    {(row.tags.length > 0 || availableTags.length > 0) && (
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        {row.tags.map((tag) => (
                          <button
                            key={tag}
                            onClick={() =>
                              patch(row.id, { tags: row.tags.filter((t) => t !== tag) })
                            }
                            className="rounded-full bg-neutral-800 px-2 py-0.5 text-[11px] text-white"
                            title="Remove tag"
                          >
                            {tag} ×
                          </button>
                        ))}
                        {availableTags
                          .filter((t) => !row.tags.includes(t))
                          .map((tag) => (
                            <button
                              key={tag}
                              onClick={() => patch(row.id, { tags: [...row.tags, tag] })}
                              className="rounded-full border border-dashed border-neutral-300 px-2 py-0.5 text-[11px] text-neutral-400 hover:border-neutral-500 hover:text-neutral-700"
                              title="Add tag"
                            >
                              + {tag}
                            </button>
                          ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {hasStatus && (
                        <select
                          value={row.status}
                          onChange={(e) => patch(row.id, { status: e.target.value })}
                          className="rounded-lg border border-neutral-300 px-2 py-1"
                        >
                          {(STATUS_OPTIONS[kind] ?? []).map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      )}
                      {row.needs_review && (
                        <button
                          onClick={() => patch(row.id, { needs_review: false })}
                          className="rounded-lg border border-neutral-300 px-2 py-1 hover:border-indigo-400"
                        >
                          Mark reviewed
                        </button>
                      )}
                      {kind === "reminders" && row.status === "pending" && (
                        <button
                          onClick={() => snooze(row.id)}
                          className="rounded-lg border border-neutral-300 px-2 py-1 hover:border-indigo-400"
                        >
                          Snooze 1h
                        </button>
                      )}
                      <button
                        onClick={() => startEdit(row)}
                        className="rounded-lg border border-neutral-300 px-2 py-1 hover:border-indigo-400"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => remove(row.id)}
                        className="rounded-lg border border-neutral-300 px-2 py-1 text-red-600 hover:border-red-400"
                      >
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
