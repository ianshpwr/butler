import Link from "next/link";
import { notFound } from "next/navigation";
import { KIND_CONFIG, listRecords, type RecordKind } from "@/lib/records";
import { RecordList } from "@/components/RecordList";
import { Shell } from "@/components/Shell";
import { NewReminderForm } from "@/components/NewReminderForm";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

function isValidKind(kind: string): kind is RecordKind {
  return kind in KIND_CONFIG;
}

export default async function RecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ session?: string }>;
}) {
  const { kind } = await params;
  const { session: sessionId } = await searchParams;
  if (!isValidKind(kind)) notFound();

  const cfg = KIND_CONFIG[kind];
  const rows = await listRecords(kind, { sessionId });
  const settings = await getSettings();

  return (
    <Shell>
      <h1 className="mb-2 text-xl font-semibold tracking-tight">{cfg.label}</h1>
      {sessionId && (
        <p className="mb-4 text-sm text-neutral-500">
          Filtered to one session.{" "}
          <Link href={`/sessions/${sessionId}`} className="text-indigo-600 hover:underline">
            View it →
          </Link>
        </p>
      )}
      <div className="mb-6" />
      {kind === "reminders" && !sessionId && <NewReminderForm />}
      <RecordList
        kind={kind}
        rows={rows}
        hasStatus={cfg.hasStatus}
        hasDate={cfg.dateCol !== null}
        primaryLabel={cfg.primaryCol === "mood" ? "Mood" : "Title"}
        availableTags={settings.custom_categories}
      />
    </Shell>
  );
}
