import { Shell } from "@/components/Shell";
import { ReviewQueue } from "@/components/ReviewQueue";
import { listAllNeedsReview } from "@/lib/records";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const items = await listAllNeedsReview();

  return (
    <Shell>
      <h1 className="mb-1 text-xl font-semibold tracking-tight">Review</h1>
      <p className="mb-6 text-sm text-neutral-500">
        Things the extractor wasn&apos;t sure about. Approve or fix in a click.
      </p>
      <ReviewQueue items={items} />
    </Shell>
  );
}
