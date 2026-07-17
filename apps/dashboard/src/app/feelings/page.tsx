import Link from "next/link";
import { Shell } from "@/components/Shell";
import { listRecords } from "@/lib/records";
import { getSettings } from "@/lib/settings";
import { dayKey } from "@/lib/dates";

function dayLabel(day: string, tz: string): string {
  const now = Date.now();
  if (day === dayKey(new Date(now), tz)) return "Today";
  if (day === dayKey(new Date(now - 86400_000), tz)) return "Yesterday";
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
  });
}

export const dynamic = "force-dynamic";

// FEELINGS — reflective, not diagnostic. Moods over time in the user's own
// words, plus what keeps coming up. Never labels, never advice.
export default async function FeelingsPage() {
  const settings = await getSettings();
  const tz = settings.timezone;
  const entries = await listRecords("mood_entries");

  // Recurring themes: the same feeling word surfacing more than once.
  const counts = new Map<string, number>();
  for (const e of entries) {
    const key = e.title.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const recurring = [...counts.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  // Group by day, newest first.
  const byDay = new Map<string, typeof entries>();
  for (const e of entries) {
    const key = dayKey(e.created_at, tz);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(e);
  }
  const days = [...byDay.keys()].sort().reverse();

  return (
    <Shell>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Feelings</h1>
      <p className="mb-6 text-sm text-neutral-500">How things have felt, in your own words.</p>

      {recurring.length > 0 && (
        <div className="mb-8 rounded-xl border border-neutral-200 bg-white p-4">
          <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
            Keeps coming up
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {recurring.map(([mood, n]) => (
              <span
                key={mood}
                className="rounded-full bg-neutral-100 px-2.5 py-1 text-sm text-neutral-700"
              >
                {mood} <span className="text-neutral-400">×{n}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-neutral-500">
            Nothing here yet. When you talk about how things feel, it lands here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {days.map((day) => (
            <section key={day}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                {dayLabel(day, tz)}
              </h2>
              <ul className="space-y-1.5">
                {byDay.get(day)!.map((e) => (
                  <li key={e.id}>
                    <details className="group rounded-xl border border-neutral-200 bg-white">
                      <summary className="flex cursor-pointer list-none items-baseline gap-2.5 px-4 py-3 [&::-webkit-details-marker]:hidden">
                        <span className="text-sm font-medium text-neutral-900">{e.title}</span>
                        {e.details && (
                          <span className="min-w-0 flex-1 truncate text-sm text-neutral-500 group-open:hidden">
                            {e.details}
                          </span>
                        )}
                      </summary>
                      <div className="px-4 pb-3">
                        {e.details && <p className="mb-2 text-sm text-neutral-600">{e.details}</p>}
                        {e.source_quote && (
                          <p className="text-sm italic leading-relaxed text-neutral-500">
                            “{e.source_quote}”
                          </p>
                        )}
                        {e.session_id && (
                          <Link
                            href={`/sessions/${e.session_id}`}
                            className="mt-1.5 inline-block text-xs text-indigo-600 hover:underline"
                          >
                            View session →
                          </Link>
                        )}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Shell>
  );
}
