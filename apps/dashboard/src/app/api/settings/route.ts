import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSettings, saveSettings } from "@/lib/settings";

export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await getSettings());
}

export async function PATCH(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const patch = await req.json();
  await saveSettings(patch);
  return NextResponse.json({ ok: true });
}
