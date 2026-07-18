import Link from "next/link";
import { Shell } from "@/components/Shell";
import { pool } from "@/lib/db";
import { DEFAULT_USER_ID } from "@/lib/settings";

export const dynamic = "force-dynamic";

// WEEKLY — a gentle look back. What you talked about, what you finished,
// what keeps coming up, how the week felt — in your own words. Information,
// never accusation.
export default async function WeeklyPage() {
  const [sessions, finished, recurring, moods, talkedAbout] = await Promise.all([
    pool.query(
      `SELECT count(*)::int AS n,
              coalesce(sum(extract(epoch FROM (ended_at - started_at)))::int, 0) AS seconds
       FROM sessions
       WHERE user_id = $1 AND deleted_at IS NULL AND status != 'manual'
         AND started_at >= now() - interval '7 days'`,
      [DEFAULT_USER_ID]
    ),
    pool.query(
      `SELECT title, project FROM tasks
       WHERE user_id = $1 AND deleted_at IS NULL AND status = 'done'
         AND updated_at >= now() - interval '7 days'
       ORDER BY updated_at DESC LIMIT 12`,
      [DEFAULT_USER_ID]
    ),
    pool.query(
      `SELECT title, project, mention_count, source_quote, source_session_id FROM tasks
       WHERE user_id = $1 AND deleted_at IS NULL AND status IN ('todo', 'doing', 'blocked')
         AND mention_count >= 2
       ORDER BY mention_count DESC, last_mentioned_at DESC LIMIT 6`,
      [DEFAULT_USER_ID]
    ),
    pool.query(
      `SELECT mood, context, source_quote, source_session_id, created_at FROM mood_entries
       WHERE user_id = $1 AND deleted_at IS NULL
         AND created_at >= now() - interval '7 days'
       ORDER BY created_at DESC LIMIT 6`,
      [DEFAULT_USER_ID]
    ),
    pool.query(
      `SELECT project, count(*)::int AS n FROM tasks
       WHERE user_id = $1 AND deleted_at IS NULL AND project IS NOT NULL
         AND created_at >= now() - interval '7 days'
       GROUP BY project ORDER BY n DESC LIMIT 5`,
      [DEFAULT_USER_ID]
    ),
  ]);

  const stats = sessions.rows[0];
  const minutes = Math.round(stats.seconds / 60);
  const nothingThisWeek =
    stats.n === 0 && finished.rows.length === 0 && moods.rows.length === 0;

  return (
    <Shell>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">This week</h1>
      <p className="mb-8 text-sm text-neutral-500">
        {stats.n === 0
          ? "A quiet week — nothing recorded."
          : `${stats.n} session${stats.n === 1 ? "" : "s"}${
              minutes > 0 ? `, about ${minutes} minute${minutes === 1 ? "" : "s"} of talking` : ""
            }.`}
      </p>

      {nothingThisWeek ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-6 py-12 text-center">
          <p className="text-sm text-neutral-500">
            Whenever you feel like talking, this page will have something to show you.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {talkedAbout.rows.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                What you talked about
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {talkedAbout.rows.map((p) => (
                  <Link
                    key={p.project}
                    href="/tasks"
                    className="rounded-full bg-neutral-100 px-2.5 py-1 text-sm text-neutral-700 hover:bg-neutral-200"
                  >
                    {p.project} <span className="text-neutral-400">×{p.n}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {finished.rows.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                Finished
              </h2>
              <ul className="space-y-1">
                {finished.rows.map((t, i) => (
                  <li key={i} className="flex items-baseline gap-2 text-sm text-neutral-700">
                    <span className="text-neutral-300">✓</span>
                    <span>{t.title}</span>
                    {t.project && <span className="text-xs text-neutral-400">{t.project}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {recurring.rows.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                Keeps coming up
              </h2>
              <p className="mb-2 text-xs text-neutral-400">
                Things you&apos;ve mentioned more than once that are still open — just so you
                can see them in one place.
              </p>
              <ul className="space-y-1.5">
                {recurring.rows.map((t, i) => (
                  <li key={i} className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm text-neutral-800">{t.title}</span>
                      <span className="shrink-0 text-xs text-neutral-400">
                        mentioned {t.mention_count}×
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {moods.rows.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
                How the week felt
              </h2>
              <ul className="space-y-1.5">
                {moods.rows.map((m, i) => (
                  <li key={i} className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
                    <p className="text-sm font-medium text-neutral-900">{m.mood}</p>
                    {m.source_quote && (
                      <p className="mt-1 text-sm italic leading-relaxed text-neutral-500">
                        “{m.source_quote}”
                      </p>
                    )}
                    {m.source_session_id && (
                      <Link
                        href={`/sessions/${m.source_session_id}`}
                        className="mt-1 inline-block text-xs text-indigo-600 hover:underline"
                      >
                        View session →
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Shell>
  );
}
