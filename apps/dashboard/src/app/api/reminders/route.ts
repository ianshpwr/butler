import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";
import { DEFAULT_USER_ID } from "@/lib/settings";

// Manual reminder creation, independent of voice (M7). Manual reminders have
// no source session (source_session_id is nullable).
export async function POST(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json();
  const { title, details, remind_at, recurrence, recurrence_days } = body;
  if (!title || !remind_at) {
    return NextResponse.json({ error: "title and remind_at required" }, { status: 400 });
  }

  const { rows } = await pool.query(
    `INSERT INTO reminders
       (source_session_id, user_id, title, context, remind_at, remind_at_text,
        recurrence, recurrence_days, source, confidence_score, needs_review, status)
     VALUES (NULL,$1,$2,$3,$4,$5,$6,$7,'manual',1.0,false,'pending')
     RETURNING id`,
    [
      DEFAULT_USER_ID,
      title,
      details || null,
      remind_at,
      "manually set",
      recurrence || "none",
      recurrence === "custom" ? recurrence_days ?? null : null,
    ]
  );
  return NextResponse.json({ ok: true, id: rows[0].id });
}
