import { Shell } from "@/components/Shell";
import { TaskItem } from "@/components/TaskItem";
import { getTodayData } from "@/lib/tasks";
import { getSettings } from "@/lib/settings";
import { AutoRefresh } from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

// TODAY — answers "what do I do now?", nothing else. Overdue, then due
// today, then up to three suggested next. Scannable in five seconds.
export default async function TodayPage() {
  const settings = await getSettings();
  const tz = settings.timezone;
  const { overdue, dueToday, suggested } = await getTodayData(tz);

  const empty = overdue.length === 0 && dueToday.length === 0 && suggested.length === 0;
  const today = new Date().toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return (
    <Shell>
      <AutoRefresh />
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Today</h1>
      <p className="mb-8 text-sm text-neutral-500">{today}</p>

      {empty ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-neutral-500">Nothing on your plate. Enjoy it.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {overdue.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-rose-600">
                Overdue
              </h2>
              <ul className="space-y-2">
                {overdue.map((t) => (
                  <TaskItem key={t.id} task={t} tz={tz} />
                ))}
              </ul>
            </section>
          )}

          {dueToday.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                Due today
              </h2>
              <ul className="space-y-2">
                {dueToday.map((t) => (
                  <TaskItem key={t.id} task={t} tz={tz} />
                ))}
              </ul>
            </section>
          )}

          {suggested.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                Up next
              </h2>
              <ul className="space-y-2">
                {suggested.map((t) => (
                  <TaskItem key={t.id} task={t} tz={tz} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Shell>
  );
}
