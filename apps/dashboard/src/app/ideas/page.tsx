import { Shell } from "@/components/Shell";
import { IdeasBoard } from "@/components/IdeasBoard";
import { listRecords } from "@/lib/records";

export const dynamic = "force-dynamic";

export default async function IdeasPage() {
  const ideas = await listRecords("ideas");

  return (
    <Shell>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Ideas</h1>
      <p className="mb-6 text-sm text-neutral-500">
        Thoughts worth keeping. No deadlines here.
      </p>
      <IdeasBoard ideas={ideas} />
    </Shell>
  );
}
