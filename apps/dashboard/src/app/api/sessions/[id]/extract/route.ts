import { NextResponse } from "next/server";
import { auth } from "@/auth";

const AGENT_SERVER_URL = process.env.AGENT_SERVER_URL ?? "http://localhost:8000";

// Proxy the extraction re-run to the agent-server (which owns the pipeline).
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  try {
    const res = await fetch(`${AGENT_SERVER_URL}/api/sessions/${id}/extract`, {
      method: "POST",
    });
    const body = await res.json().catch(() => ({}));
    return NextResponse.json(body, { status: res.status });
  } catch {
    return NextResponse.json(
      { error: "agent-server unreachable" },
      { status: 502 }
    );
  }
}
