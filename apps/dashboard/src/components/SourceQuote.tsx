import Link from "next/link";

/** The "why is this here?" answer: the exact transcript line a record came
 * from, linking back to its session. Rendered in every expanded record. */
export function SourceQuote({
  quote,
  sessionId,
}: {
  quote: string | null;
  sessionId: string | null;
}) {
  if (!quote && !sessionId) return null;
  return (
    <div className="mt-3 rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2">
      {quote && <p className="text-sm italic leading-relaxed text-neutral-600">“{quote}”</p>}
      {sessionId && (
        <Link
          href={`/sessions/${sessionId}`}
          className="mt-1 inline-block text-xs text-indigo-600 hover:underline"
        >
          View session →
        </Link>
      )}
    </div>
  );
}
