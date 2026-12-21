/** "Just now", "12 min ago", "3 h ago", then the date. */
export function ago(iso: string, now = Date.now()) {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

/** "09:12": the time of day, for a row under a day heading. */
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

/** "Today", "Yesterday", or "Mon 14 Dec" (with the year when it isn't this one), in the person's own time zone. */
export function dayLabel(iso: string, now = new Date()) {
  const day = new Date(iso);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(now) - start(day)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return day.toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Rows split under day headings, newest first, keeping their order. */
export function byDay<T extends { createdAt: string }>(rows: T[]): { day: string; rows: T[] }[] {
  const groups: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const day = dayLabel(row.createdAt);
    const last = groups.at(-1);
    if (last?.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups;
}

/**
 * Picked days ("2026-12-16") as the instants the API filters on: the start of
 * `from` and the end of `to`, in the person's own time zone, so "16 Dec" means
 * their 16 Dec.
 */
export function dayRange<T extends { from?: string; to?: string }>(filters: T): T {
  const day = (date: string | undefined, end: boolean) => {
    if (!date) return undefined;
    const at = new Date(`${date}T00:00:00`);
    if (end) {
      at.setDate(at.getDate() + 1);
      at.setMilliseconds(-1);
    }
    return at.toISOString();
  };
  return { ...filters, from: day(filters.from, false), to: day(filters.to, true) };
}
