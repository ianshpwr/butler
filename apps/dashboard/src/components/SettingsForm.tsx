"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { UserSettings } from "@/lib/settings";

const CATEGORY_TOGGLES: { key: keyof UserSettings; label: string }[] = [
  { key: "notify_tasks", label: "Tasks" },
  { key: "notify_deadlines", label: "Deadlines" },
  { key: "notify_reminders", label: "Reminders" },
  { key: "notify_ideas", label: "Ideas" },
  { key: "notify_mood", label: "Feelings" },
];

// A representative set; the browser also accepts any valid IANA zone typed in.
const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Singapore",
  "Australia/Sydney",
  "UTC",
];

export function SettingsForm({ initial }: { initial: UserSettings }) {
  const router = useRouter();
  const [s, setS] = useState<UserSettings>(initial);
  const [saved, setSaved] = useState(false);
  const [newTag, setNewTag] = useState("");

  function update<K extends keyof UserSettings>(key: K, value: UserSettings[K]) {
    setS((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  }

  async function save() {
    await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(s),
    });
    setSaved(true);
    router.refresh();
  }

  function addTag() {
    const t = newTag.trim();
    if (t && !s.custom_categories.includes(t)) {
      update("custom_categories", [...s.custom_categories, t]);
    }
    setNewTag("");
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="mb-1 text-sm font-semibold">Notifications by category</h2>
        <p className="mb-4 text-xs text-neutral-500">
          Reminders and deadlines can send push notifications. Toggle which categories notify you.
        </p>
        <div className="space-y-2">
          {CATEGORY_TOGGLES.map(({ key, label }) => (
            <label key={key} className="flex items-center justify-between text-sm">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={s[key] as boolean}
                onChange={(e) => update(key, e.target.checked as never)}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold">Quiet hours</h2>
        <label className="mb-3 flex items-center justify-between text-sm">
          <span>Enable quiet hours</span>
          <input
            type="checkbox"
            checked={s.quiet_hours_enabled}
            onChange={(e) => update("quiet_hours_enabled", e.target.checked)}
          />
        </label>
        {s.quiet_hours_enabled && (
          <div className="flex items-center gap-4 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-neutral-500">From</span>
              <input
                type="time"
                value={s.quiet_start?.slice(0, 5) ?? ""}
                onChange={(e) => update("quiet_start", e.target.value)}
                className="rounded-lg border border-neutral-300 px-2 py-1"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-neutral-500">To</span>
              <input
                type="time"
                value={s.quiet_end?.slice(0, 5) ?? ""}
                onChange={(e) => update("quiet_end", e.target.value)}
                className="rounded-lg border border-neutral-300 px-2 py-1"
              />
            </label>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold">Timezone</h2>
        <input
          list="tz-options"
          value={s.timezone}
          onChange={(e) => update("timezone", e.target.value)}
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <datalist id="tz-options">
          {COMMON_TIMEZONES.map((tz) => (
            <option key={tz} value={tz} />
          ))}
        </datalist>
        <p className="mt-2 text-xs text-neutral-500">
          Used to resolve relative dates (&ldquo;next Friday&rdquo;) and quiet hours.
        </p>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="mb-1 text-sm font-semibold">Custom categories / tags</h2>
        <p className="mb-4 text-xs text-neutral-500">
          Add your own tags beyond the default five, then apply them to records.
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          {s.custom_categories.map((tag) => (
            <span
              key={tag}
              className="flex items-center gap-1 rounded-full bg-neutral-100 px-3 py-1 text-xs"
            >
              {tag}
              <button
                onClick={() =>
                  update(
                    "custom_categories",
                    s.custom_categories.filter((t) => t !== tag)
                  )
                }
                className="text-neutral-400 hover:text-red-500"
              >
                ×
              </button>
            </span>
          ))}
          {s.custom_categories.length === 0 && (
            <span className="text-xs text-neutral-400">No custom tags yet.</span>
          )}
        </div>
        <div className="flex gap-2">
          <input
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addTag()}
            placeholder="e.g. work, health, finance"
            className="flex-1 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm"
          />
          <button
            onClick={addTag}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm hover:border-indigo-400"
          >
            Add
          </button>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <button
          onClick={save}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          Save settings
        </button>
        {saved && <span className="text-sm text-green-600">Saved.</span>}
      </div>
    </div>
  );
}
