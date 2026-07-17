import { pool } from "@/lib/db";
import { DEFAULT_USER_ID } from "@/lib/settings";
import { SideNav } from "@/components/SideNav";

async function getReviewCount(): Promise<number> {
  const tables = ["tasks", "deadlines", "reminders", "ideas", "mood_entries"];
  const unions = tables
    .map(
      (t) =>
        `SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1 AND needs_review = true AND deleted_at IS NULL`
    )
    .join(" UNION ALL ");
  const { rows } = await pool.query(`SELECT sum(n)::int AS total FROM (${unions}) c`, [
    DEFAULT_USER_ID,
  ]);
  return rows[0]?.total ?? 0;
}

export async function Shell({ children }: { children: React.ReactNode }) {
  const reviewCount = await getReviewCount();

  return (
    <div className="flex min-h-screen">
      <SideNav reviewCount={reviewCount} />
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-16 md:px-8 md:py-12">{children}</div>
      </main>
    </div>
  );
}
