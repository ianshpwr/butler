import Link from "next/link";
import { Shell } from "@/components/Shell";
import { NewReminderForm } from "@/components/NewReminderForm";
import { listTimelineItems, type TimelineItem } from "@/lib/tasks";
import { getSettings } from "@/lib/settings";
import { dayKey, fmtTime } from "@/lib/dates";

export const dynamic = "force-dynamic";

const KIND_STYLE: Record<TimelineItem["kind"], { dot: string; label: string }> = {
  task: { dot: "bg-indigo-500", label: "task" },
  event: { dot: "bg-neutral-400", label: "event" },
  reminder: { dot: "bg-amber-400", label: "reminder" },
};

function monthParam(d: Date, tz: string): string {
  return dayKey(d, tz).slice(0, 7);
}

export default async function TimelinePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const sp = await searchParams;
  const settings = await getSettings();
  const tz = settings.timezone;

  const now = new Date();
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : monthParam(now, tz);
  const [year, m] = month.split("-").map(Number);

  // Query with a slack window, then bucket by day in the user's timezone.
  const from = new Date(Date.UTC(year, m - 1, 1) - 2 * 86400_000);
  const to = new Date(Date.UTC(year, m - 1, 1) + 33 * 86400_000);
  const items = await listTimelineItems(from.toISOString(), to.toISOString());

  const byDay = new Map<string, TimelineItem[]>();
  for (const item of items) {
    const key = dayKey(item.when, tz);
    if (!key.startsWith(month)) continue;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(item);
  }

  const daysInMonth = new Date(year, m, 0).getDate();
  const firstWeekday = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7; // Monday-start
  const todayKey = dayKey(now, tz);

  const prev = new Date(Date.UTC(year, m - 2, 1));
  const next = new Date(Date.UTC(year, m, 1));
  const fmtMonth = new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const agendaDays = [...byDay.keys()].sort();

  return (
    <Shell>
      <div className="mb-6 flex items-end justify-between">
        <div>
          <h1 className="mb-1 text-xl font-semibold tracking-tight">Timeline</h1>
          <p className="text-sm text-neutral-500">Everything with a date on it.</p>
        </div>
        <div className="flex items-center gap-1 text-sm">
          <Link
            href={`/timeline?month=${monthParam(prev, "UTC")}`}
            className="rounded-lg px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Previous month"
          >
            ←
          </Link>
          <span className="min-w-32 text-center font-medium text-neutral-700">{fmtMonth}</span>
          <Link
            href={`/timeline?month=${monthParam(next, "UTC")}`}
            className="rounded-lg px-2 py-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Next month"
          >
            →
          </Link>
        </div>
      </div>

      {/* Month grid */}
      <div className="mb-8 overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <div className="grid grid-cols-7 border-b border-neutral-100 text-center text-[11px] font-medium uppercase tracking-wide text-neutral-400">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="py-2">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((day, i) => {
            if (day === null) return <div key={`x${i}`} className="min-h-16 border-b border-r border-neutral-50" />;
            const key = `${month}-${String(day).padStart(2, "0")}`;
            const dayItems = byDay.get(key) ?? [];
            const isToday = key === todayKey;
            return (
              <div
                key={key}
                className={`min-h-16 border-b border-r border-neutral-50 p-1 ${
                  isToday ? "bg-indigo-50/50" : ""
                }`}
              >
                <span
                  className={`mb-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                    isToday ? "bg-indigo-600 font-medium text-white" : "text-neutral-500"
                  }`}
                >
                  {day}
                </span>
                <div className="space-y-0.5">
                  {dayItems.slice(0, 2).map((it) => (
                    <a
                      key={`${it.kind}${it.id}`}
                      href={`#day-${key}`}
                      className={`block truncate rounded px-1 py-px text-[10px] leading-4 ${
                        it.status === "done" || it.status === "completed"
                          ? "text-neutral-300 line-through"
                          : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"
                      }`}
                      title={it.title}
                    >
                      {it.title}
                    </a>
                  ))}
                  {dayItems.length > 2 && (
                    <a href={`#day-${key}`} className="block px-1 text-[10px] text-neutral-400">
                      +{dayItems.length - 2} more
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Agenda */}
      {agendaDays.length === 0 ? (
        <p className="mb-8 text-sm text-neutral-500">Nothing scheduled this month.</p>
      ) : (
        <div className="mb-8 space-y-6">
          {agendaDays.map((key) => (
            <section key={key} id={`day-${key}`}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                {new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
                {key === todayKey && <span className="ml-2 text-indigo-600">today</span>}
              </h2>
              <ul className="space-y-1.5">
                {byDay.get(key)!.map((it) => (
                  <li key={`${it.kind}${it.id}`}>
                    <details className="group rounded-xl border border-neutral-200 bg-white">
                      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_STYLE[it.kind].dot}`} />
                        <span className="w-16 shrink-0 text-xs text-neutral-400">
                          {fmtTime(it.when, tz)}
                        </span>
                        <span
                          className={`min-w-0 flex-1 truncate text-sm ${
                            it.status === "done" || it.status === "completed"
                              ? "text-neutral-400 line-through"
                              : "text-neutral-900"
                          }`}
                        >
                          {it.title}
                        </span>
                        <span className="shrink-0 text-[11px] text-neutral-400">
                          {KIND_STYLE[it.kind].label}
                        </span>
                      </summary>
                      <div className="border-t border-neutral-100 px-3.5 py-2.5">
                        {it.context && (
                          <p className="mb-1 text-sm text-neutral-600">{it.context}</p>
                        )}
                        {it.source_quote && (
                          <p className="text-sm italic text-neutral-500">“{it.source_quote}”</p>
                        )}
                        <div className="mt-1.5 flex gap-3 text-xs">
                          {it.source_session_id && (
                            <Link
                              href={`/sessions/${it.source_session_id}`}
                              className="text-indigo-600 hover:underline"
                            >
                              View session →
                            </Link>
                          )}
                          <Link
                            href={
                              it.kind === "task"
                                ? "/tasks?group=due"
                                : `/records/${it.kind === "event" ? "deadlines" : "reminders"}`
                            }
                            className="text-neutral-400 hover:text-neutral-700"
                          >
                            Open in {it.kind === "task" ? "Tasks" : it.kind === "event" ? "Events" : "Reminders"}
                          </Link>
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <details className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
        <summary className="cursor-pointer list-none text-sm text-neutral-500 hover:text-neutral-900 [&::-webkit-details-marker]:hidden">
          + Add a reminder manually
        </summary>
        <div className="pt-3">
          <NewReminderForm />
        </div>
      </details>
    </Shell>
  );
}
