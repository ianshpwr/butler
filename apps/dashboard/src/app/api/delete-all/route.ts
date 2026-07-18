import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { pool } from "@/lib/db";
import { DEFAULT_USER_ID } from "@/lib/settings";

// Permanent, unrecoverable deletion of everything the user has said and
// everything derived from it. This is the one intentional exception to
// soft-deletes: the user exercising their right to disappear. Requires a
// typed confirmation phrase from the settings UI.
export async function POST(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { confirm } = await req.json().catch(() => ({}));
  if (confirm !== "delete everything") {
    return NextResponse.json({ error: "confirmation phrase required" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Records first (FKs), then sessions, then device/settings state.
    for (const table of ["tasks", "deadlines", "reminders", "ideas", "mood_entries"]) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [DEFAULT_USER_ID]);
    }
    await client.query(`DELETE FROM sessions WHERE user_id = $1`, [DEFAULT_USER_ID]);
    await client.query(`DELETE FROM push_tokens WHERE user_id = $1`, [DEFAULT_USER_ID]);
    await client.query(`DELETE FROM user_settings WHERE user_id = $1`, [DEFAULT_USER_ID]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return NextResponse.json({ ok: true });
}
