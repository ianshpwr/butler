import Link from "next/link";
import { listSessions, excerpt, durationLabel, type SessionCounts } from "@/lib/sessions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

const LANGUAGE_LABEL: Record<string, string> = {
  english: "English",
  hindi: "Hindi",
  hinglish: "Hinglish",
  unknown: "Unknown",
};

function producedLabel(counts: SessionCounts): string {
  const parts: string[] = [];
  const add = (n: number, singular: string, plural = singular + "s") => {
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  add(counts.tasks, "task");
  add(counts.events, "event");
  add(counts.reminders, "reminder");
  add(counts.ideas, "idea");
  add(counts.moods, "mood entry", "mood entries");
  return parts.join(", ");
}

export default async function SessionsPage() {
  const sessions = await listSessions();

  return (
    <Shell>
      <AutoRefresh />
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Sessions</h1>
      <p className="mb-8 text-sm text-neutral-500">Every rant, and what it turned into.</p>

      {sessions.length === 0 ? (
        <p className="text-sm text-neutral-500">
          No sessions yet. Talk to the app on your phone and it&apos;ll show up here.
        </p>
      ) : (
        <ul className="space-y-2">
          {sessions.map((s) => {
            const produced = producedLabel(s.counts);
            return (
              <li key={s.id}>
                <Link
                  href={`/sessions/${s.id}`}
                  className="block rounded-xl border border-neutral-200 bg-white p-4 transition hover:border-indigo-300 hover:shadow-sm"
                >
                  <div className="mb-1 flex items-center justify-between text-xs text-neutral-500">
                    <span>
                      {new Date(s.started_at).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                    <span className="flex items-center gap-2">
                      <span>{durationLabel(s.started_at, s.ended_at)}</span>
                      <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600">
                        {LANGUAGE_LABEL[s.primary_language ?? "unknown"] ?? s.primary_language}
                      </span>
                      {s.extraction_status === "failed" && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                          extraction failed
                        </span>
                      )}
                      {(s.extraction_status === "pending" || s.extraction_status === "running") && (
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-500">
                          sorting…
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="truncate text-sm text-neutral-800">
                    {excerpt(s.transcript) || "(no transcript)"}
                  </p>
                  {produced && (
                    <p className="mt-1.5 text-xs text-indigo-600">→ {produced}</p>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Shell>
  );
}
