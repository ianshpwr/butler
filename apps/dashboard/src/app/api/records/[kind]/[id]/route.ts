import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { KIND_CONFIG, updateRecord, deleteRecord, type RecordKind } from "@/lib/records";

function isValidKind(kind: string): kind is RecordKind {
  return kind in KIND_CONFIG;
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> }
) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { kind, id } = await params;
  if (!isValidKind(kind)) {
    return NextResponse.json({ error: "invalid kind" }, { status: 400 });
  }

  const patch = await req.json();
  await updateRecord(kind, id, patch);
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ kind: string; id: string }> }
) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { kind, id } = await params;
  if (!isValidKind(kind)) {
    return NextResponse.json({ error: "invalid kind" }, { status: 400 });
  }

  await deleteRecord(kind, id);
  return NextResponse.json({ ok: true });
}
