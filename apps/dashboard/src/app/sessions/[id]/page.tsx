import Link from "next/link";
import { notFound } from "next/navigation";
import { getSession, durationLabel, type SessionCounts } from "@/lib/sessions";
import { GlossPanel } from "@/components/GlossPanel";
import { Shell } from "@/components/Shell";
import { RetryExtraction } from "@/components/RetryExtraction";
import { AutoRefresh } from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

const PRODUCED: { key: keyof SessionCounts; label: (n: number) => string; href: string }[] = [
  { key: "tasks", label: (n) => `${n} task${n === 1 ? "" : "s"}`, href: "/records/tasks" },
  { key: "events", label: (n) => `${n} event${n === 1 ? "" : "s"}`, href: "/records/deadlines" },
  { key: "reminders", label: (n) => `${n} reminder${n === 1 ? "" : "s"}`, href: "/records/reminders" },
  { key: "ideas", label: (n) => `${n} idea${n === 1 ? "" : "s"}`, href: "/records/ideas" },
  { key: "moods", label: (n) => `${n} mood ${n === 1 ? "entry" : "entries"}`, href: "/records/mood_entries" },
];

export default async function SessionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSession(id);
  if (!session) notFound();

  const produced = PRODUCED.filter((p) => session.counts[p.key] > 0);
  const extracting =
    session.extraction_status === "pending" || session.extraction_status === "running";

  return (
    <Shell>
      {extracting && <AutoRefresh />}
      <Link
        href="/sessions"
        className="mb-6 inline-block text-sm text-indigo-600 hover:underline"
      >
        ← All sessions
      </Link>

      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            {new Date(session.started_at).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </h1>
          <p className="text-sm text-neutral-500">
            {durationLabel(session.started_at, session.ended_at)} · {session.primary_language}
          </p>
        </div>
        {session.extraction_status === "done" && (
          <RetryExtraction sessionId={session.id} />
        )}
      </div>

      {session.extraction_status === "failed" && (
        <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4">
          <p className="mb-1 text-sm font-medium text-rose-800">
            Sorting this session didn&apos;t finish.
          </p>
          <p className="mb-3 text-sm text-rose-700">
            Your transcript is safe below — nothing was lost. You can retry the sorting step.
          </p>
          <RetryExtraction sessionId={session.id} label="Retry" />
        </div>
      )}

      <div className="mb-6 rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
          This session produced
        </h2>
        {extracting ? (
          <p className="text-sm text-neutral-400">Sorting what you said…</p>
        ) : produced.length === 0 ? (
          <p className="text-sm text-neutral-400">
            Nothing was extracted from this session.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {produced.map((p) => (
              <Link
                key={p.key}
                href={`${p.href}?session=${id}`}
                className="rounded-full bg-indigo-50 px-3 py-1 text-sm text-indigo-700 hover:bg-indigo-100"
              >
                {p.label(session.counts[p.key])}
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="mb-6 rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Original transcript
        </h2>
        <div className="space-y-2">
          {session.transcript.length === 0 && (
            <p className="text-sm text-neutral-400">(empty)</p>
          )}
          {session.transcript.map((t, i) => (
            <p key={i} className="text-sm leading-relaxed">
              <span className="font-medium text-neutral-500">
                {t.role === "user" ? "You: " : "Agent: "}
              </span>
              <span className="text-neutral-800">{t.text}</span>
            </p>
          ))}
        </div>
      </div>

      <GlossPanel sessionId={session.id} />
    </Shell>
  );
}
