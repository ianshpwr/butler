"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { RecordKind, RecordRow } from "@/lib/records";

const KIND_LABEL: Record<RecordKind, string> = {
  tasks: "Task",
  deadlines: "Event",
  reminders: "Reminder",
  ideas: "Idea",
  mood_entries: "Feeling",
};

export function ReviewQueue({ items }: { items: { kind: RecordKind; row: RecordRow }[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const keyOf = (kind: string, id: string) => `${kind}:${id}`;
  const allSelected = items.length > 0 && selected.size === items.length;

  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  async function bulk(action: "approve" | "delete", only?: { kind: string; id: string }[]) {
    const payload =
      only ??
      [...selected].map((k) => {
        const [kind, id] = k.split(":");
        return { kind, id };
      });
    if (payload.length === 0) return;
    if (action === "delete" && !confirm(`Delete ${payload.length} item(s)?`)) return;
    setBusy(true);
    await fetch("/api/review/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, items: payload }),
    });
    setBusy(false);
    setSelected(new Set());
    router.refresh();
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
        <p className="text-sm text-neutral-500">All clear. Nothing needs a second look.</p>
      </div>
    );
  }

  return (
    <div className={busy ? "pointer-events-none opacity-60" : ""}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-neutral-500">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() =>
              setSelected(
                allSelected ? new Set() : new Set(items.map((i) => keyOf(i.kind, i.row.id)))
              )
            }
          />
          Select all
        </label>
        <div className="ml-auto flex gap-2">
          <button
            onClick={() => bulk("approve")}
            disabled={selected.size === 0}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
          >
            Approve {selected.size > 0 && `(${selected.size})`}
          </button>
          <button
            onClick={() => bulk("delete")}
            disabled={selected.size === 0}
            className="rounded-lg border border-neutral-200 px-3 py-1.5 text-xs text-rose-600 hover:border-rose-200 disabled:opacity-40"
          >
            Delete {selected.size > 0 && `(${selected.size})`}
          </button>
        </div>
      </div>

      <ul className="space-y-2">
        {items.map(({ kind, row }) => {
          const key = keyOf(kind, row.id);
          return (
            <li
              key={key}
              className={`rounded-xl border bg-white p-4 ${
                selected.has(key) ? "border-indigo-300" : "border-neutral-200"
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={() => toggle(key)}
                  className="mt-1"
                />
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-400">
                      {KIND_LABEL[kind]}
                    </span>
                    <span className="text-[11px] text-neutral-400">
                      confidence {Math.round(row.confidence_score * 100)}%
                    </span>
                  </div>
                  <p className="text-sm font-medium text-neutral-900">{row.title}</p>
                  {row.details && <p className="mt-0.5 text-sm text-neutral-600">{row.details}</p>}
                  {row.source_quote && (
                    <p className="mt-2 text-sm italic text-neutral-500">“{row.source_quote}”</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    {row.session_id && (
                      <Link
                        href={`/sessions/${row.session_id}`}
                        className="text-indigo-600 hover:underline"
                      >
                        View session →
                      </Link>
                    )}
                    <button
                      onClick={() => bulk("approve", [{ kind, id: row.id }])}
                      className="text-neutral-500 hover:text-neutral-900"
                    >
                      Looks right
                    </button>
                    <button
                      onClick={() => bulk("delete", [{ kind, id: row.id }])}
                      className="text-rose-600 hover:underline"
                    >
                      Delete
                    </button>
                    <Link
                      href={kind === "tasks" ? "/tasks" : `/records/${kind}`}
                      className="text-neutral-400 hover:text-neutral-700"
                    >
                      Edit in list →
                    </Link>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
