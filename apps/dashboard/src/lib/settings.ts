import { pool } from "@/lib/db";

// Single-user MVP — matches DEFAULT_USER_ID in the agent-server.
export const DEFAULT_USER_ID = "00000000-0000-0000-0000-000000000001";

export type UserSettings = {
  notify_tasks: boolean;
  notify_deadlines: boolean;
  notify_reminders: boolean;
  notify_ideas: boolean;
  notify_mood: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
  timezone: string;
  custom_categories: string[];
};

const DEFAULTS: UserSettings = {
  notify_tasks: true,
  notify_deadlines: true,
  notify_reminders: true,
  notify_ideas: true,
  notify_mood: true,
  quiet_hours_enabled: false,
  quiet_start: null,
  quiet_end: null,
  timezone: "Asia/Kolkata",
  custom_categories: [],
};

export async function getSettings(): Promise<UserSettings> {
  const { rows } = await pool.query(
    `SELECT notify_tasks, notify_deadlines, notify_reminders, notify_ideas, notify_mood,
            quiet_hours_enabled, quiet_start::text, quiet_end::text, timezone, custom_categories
     FROM user_settings WHERE user_id = $1`,
    [DEFAULT_USER_ID]
  );
  if (rows.length === 0) return { ...DEFAULTS };
  return rows[0];
}

export async function saveSettings(patch: Partial<UserSettings>): Promise<void> {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await pool.query(
    `INSERT INTO user_settings
       (user_id, notify_tasks, notify_deadlines, notify_reminders, notify_ideas, notify_mood,
        quiet_hours_enabled, quiet_start, quiet_end, timezone, custom_categories, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now())
     ON CONFLICT (user_id) DO UPDATE SET
       notify_tasks = EXCLUDED.notify_tasks,
       notify_deadlines = EXCLUDED.notify_deadlines,
       notify_reminders = EXCLUDED.notify_reminders,
       notify_ideas = EXCLUDED.notify_ideas,
       notify_mood = EXCLUDED.notify_mood,
       quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
       quiet_start = EXCLUDED.quiet_start,
       quiet_end = EXCLUDED.quiet_end,
       timezone = EXCLUDED.timezone,
       custom_categories = EXCLUDED.custom_categories,
       updated_at = now()`,
    [
      DEFAULT_USER_ID,
      next.notify_tasks,
      next.notify_deadlines,
      next.notify_reminders,
      next.notify_ideas,
      next.notify_mood,
      next.quiet_hours_enabled,
      next.quiet_start || null,
      next.quiet_end || null,
      next.timezone,
      next.custom_categories,
    ]
  );
}
