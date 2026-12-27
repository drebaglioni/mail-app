const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DAY_AND_YEAR = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const DAYS_BY_NAME = 6;

/** The day in as few letters as say which one; null for today. */
function shortDay(date: Date, now: Date): string | null {
  if (date.toDateString() === now.toDateString()) return null;
  const days = (now.getTime() - date.getTime()) / 86_400_000;
  if (days > 0 && days < DAYS_BY_NAME) return WEEKDAY.format(date);
  return (date.getFullYear() === now.getFullYear() ? DAY : DAY_AND_YEAR).format(date);
}

/** The clock today, the weekday this week, and the date before that. */
export function shortDate(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const day = shortDay(date, now);
  if (day !== null) return day;
  // The list runs newest first, so AM and PM say nothing new
  return CLOCK.formatToParts(date)
    .filter(({ type }) => type !== "dayPeriod")
    .map(({ value }) => value)
    .join("")
    .trim();
}

/** The same with the time of day, for an open email. */
export function dateAndTime(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return [shortDay(date, now), CLOCK.format(date)].filter(Boolean).join(" ");
}
