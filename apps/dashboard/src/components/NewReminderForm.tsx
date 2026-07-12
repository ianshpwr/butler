"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function NewReminderForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [recurrence, setRecurrence] = useState("none");
  const [recurrenceDays, setRecurrenceDays] = useState(3);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch("/api/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        details,
        remind_at: new Date(remindAt).toISOString(),
        recurrence,
        recurrence_days: recurrence === "custom" ? recurrenceDays : null,
      }),
    });
    setSaving(false);
    setOpen(false);
    setTitle("");
    setDetails("");
    setRemindAt("");
    setRecurrence("none");
    router.refresh();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mb-4 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
      >
        + New reminder
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="mb-4 space-y-3 rounded-xl border border-neutral-200 bg-white p-4"
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
        placeholder="What should I remind you about?"
        className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
      />
      <input
        value={details}
        onChange={(e) => setDetails(e.target.value)}
        placeholder="Details (optional)"
        className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex flex-col gap-1 text-xs text-neutral-500">
          When
          <input
            type="datetime-local"
            value={remindAt}
            onChange={(e) => setRemindAt(e.target.value)}
            required
            className="rounded-lg border border-neutral-300 px-2 py-1 text-sm text-neutral-900"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-neutral-500">
          Repeat
          <select
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value)}
            className="rounded-lg border border-neutral-300 px-2 py-1 text-sm text-neutral-900"
          >
            <option value="none">Once</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="custom">Every N days</option>
          </select>
        </label>
        {recurrence === "custom" && (
          <label className="flex flex-col gap-1 text-xs text-neutral-500">
            Days
            <input
              type="number"
              min={1}
              value={recurrenceDays}
              onChange={(e) => setRecurrenceDays(parseInt(e.target.value, 10) || 1)}
              className="w-20 rounded-lg border border-neutral-300 px-2 py-1 text-sm text-neutral-900"
            />
          </label>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving ? "Saving…" : "Create reminder"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
