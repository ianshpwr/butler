/** Date formatting pinned to the user's timezone (server renders must not
 * leak the server's locale/zone). */

export function dayKey(iso: string | Date, tz: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
}

export function fmtDay(iso: string | Date, tz: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: tz, weekday: "short", month: "short", day: "numeric",
  });
}

export function fmtTime(iso: string | Date, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone: tz, hour: "numeric", minute: "2-digit",
  });
}

export function fmtDateTime(iso: string | Date, tz: string): string {
  return `${fmtDay(iso, tz)}, ${fmtTime(iso, tz)}`;
}

/** "Today" / "Tomorrow" / "Yesterday" / "Fri, Jul 18" */
export function relativeDay(iso: string | Date, tz: string): string {
  const key = dayKey(iso, tz);
  const now = Date.now();
  if (key === dayKey(new Date(now), tz)) return "Today";
  if (key === dayKey(new Date(now + 86400_000), tz)) return "Tomorrow";
  if (key === dayKey(new Date(now - 86400_000), tz)) return "Yesterday";
  return fmtDay(iso, tz);
}
