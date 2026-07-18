"use client";

import { useState } from "react";

// Your-data section: export everything, or permanently erase everything.
export function DataControls() {
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState("");

  async function deleteAll() {
    setDeleting(true);
    setError("");
    const res = await fetch("/api/delete-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: confirmText }),
    });
    setDeleting(false);
    if (res.ok) {
      setDeleted(true);
    } else {
      setError("Deletion failed — nothing was removed.");
    }
  }

  if (deleted) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <p className="text-sm text-neutral-600">
          Everything has been permanently deleted. Your account still works — talk to the
          app whenever you like and it starts fresh.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h3 className="mb-1 text-sm font-medium text-neutral-900">Export your data</h3>
        <p className="mb-3 text-sm text-neutral-500">
          Everything — transcripts, tasks, ideas, feelings — as one JSON file.
        </p>
        <a
          href="/api/export"
          className="inline-block rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-neutral-300"
        >
          Download export
        </a>
      </div>

      <div className="rounded-xl border border-rose-200 bg-white p-4">
        <h3 className="mb-1 text-sm font-medium text-rose-800">Delete everything</h3>
        <p className="mb-3 text-sm text-neutral-500">
          Permanently erases every session, transcript, and extracted record. This cannot
          be undone. Consider exporting first. Type{" "}
          <span className="font-mono text-neutral-700">delete everything</span> to confirm.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="delete everything"
            className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-sm focus:border-rose-400 focus:outline-none"
          />
          <button
            onClick={deleteAll}
            disabled={confirmText !== "delete everything" || deleting}
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40"
          >
            {deleting ? "Deleting…" : "Permanently delete"}
          </button>
        </div>
        {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
      </div>
    </div>
  );
}
