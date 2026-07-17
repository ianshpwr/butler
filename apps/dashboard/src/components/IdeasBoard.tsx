"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { RecordRow } from "@/lib/records";

// Searchable ideas board. No due dates, no status, no pressure — just a
// place thoughts land and can be found again.
export function IdeasBoard({ ideas }: { ideas: RecordRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDetails, setDraftDetails] = useState("");

  const q = query.trim().toLowerCase();
  const visible = q
    ? ideas.filter((i) =>
        [i.title, i.details, i.source_quote, ...(i.tags ?? [])]
          .filter(Boolean)
          .some((s) => s!.toLowerCase().includes(q))
      )
    : ideas;

  async function patch(id: string, body: Record<string, unknown>) {
    await fetch(`/api/records/ideas/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    router.refresh();
  }

  async function remove(id: string) {
    if (!confirm("Delete this idea?")) return;
    await fetch(`/api/records/ideas/${id}`, { method: "DELETE" });
    router.refresh();
  }

  return (
    <div>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search ideas…"
        className="mb-5 w-full rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-sm placeholder:text-neutral-400 focus:border-indigo-400 focus:outline-none"
      />

      {visible.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-neutral-500">
            {q ? "No ideas match that." : "No ideas captured yet. They'll collect here as you talk."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {visible.map((idea) => {
            const expanded = expandedId === idea.id;
            const editing = editingId === idea.id;
            return (
              <div
                key={idea.id}
                className="cursor-pointer rounded-xl border border-neutral-200 bg-white p-4 transition hover:border-neutral-300"
                onClick={() => !editing && setExpandedId(expanded ? null : idea.id)}
              >
                {editing ? (
                  <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-sm focus:border-indigo-400 focus:outline-none"
                    />
                    <textarea
                      value={draftDetails}
                      onChange={(e) => setDraftDetails(e.target.value)}
                      rows={3}
                      className="w-full rounded-lg border border-neutral-200 px-2.5 py-1.5 text-sm focus:border-indigo-400 focus:outline-none"
                      placeholder="Details"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={async () => {
                          await patch(idea.id, { title: draftTitle, details: draftDetails });
                          setEditingId(null);
                        }}
                        className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-neutral-200 px-3 py-1 text-xs text-neutral-600"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-sm font-medium text-neutral-900">{idea.title}</p>
                    {idea.details && (
                      <p className={`mt-1 text-sm text-neutral-600 ${expanded ? "" : "line-clamp-2"}`}>
                        {idea.details}
                      </p>
                    )}
                    {(idea.tags?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {idea.tags.map((t) => (
                          <span key={t} className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-500">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                    {expanded && (
                      <div onClick={(e) => e.stopPropagation()}>
                        {idea.source_quote && (
                          <div className="mt-3 rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2">
                            <p className="text-sm italic text-neutral-600">“{idea.source_quote}”</p>
                            {idea.session_id && (
                              <Link
                                href={`/sessions/${idea.session_id}`}
                                className="mt-1 inline-block text-xs text-indigo-600 hover:underline"
                              >
                                View session →
                              </Link>
                            )}
                          </div>
                        )}
                        <div className="mt-3 flex gap-2 text-xs">
                          <button
                            onClick={() => {
                              setEditingId(idea.id);
                              setDraftTitle(idea.title);
                              setDraftDetails(idea.details ?? "");
                            }}
                            className="rounded-lg border border-neutral-200 px-2.5 py-1 text-neutral-600 hover:border-neutral-300"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => remove(idea.id)}
                            className="rounded-lg border border-neutral-200 px-2.5 py-1 text-rose-600 hover:border-rose-200"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
