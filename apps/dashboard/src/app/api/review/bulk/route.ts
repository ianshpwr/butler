import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { KIND_CONFIG, updateRecord, deleteRecord, type RecordKind } from "@/lib/records";

type BulkItem = { kind: string; id: string };

// Batch actions for the review queue: approve (clear needs_review) or
// delete (soft). Applied item by item; partial failure reports what failed.
export async function POST(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { action, items } = (await req.json()) as { action: string; items: BulkItem[] };
  if (!["approve", "delete"].includes(action) || !Array.isArray(items)) {
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  const failed: BulkItem[] = [];
  for (const item of items) {
    if (!(item.kind in KIND_CONFIG)) {
      failed.push(item);
      continue;
    }
    try {
      if (action === "approve") {
        await updateRecord(item.kind as RecordKind, item.id, { needs_review: false });
      } else {
        await deleteRecord(item.kind as RecordKind, item.id);
      }
    } catch {
      failed.push(item);
    }
  }
  return NextResponse.json({ ok: failed.length === 0, failed });
}
