import { getSenderIdentity } from "../services/email-capsule";

const SHAPES = ["circle", "rounded", "arch", "leaf", "drop", "bowl"] as const;

function initials(name: string): string {
  const words = name.split(/[\s.@_-]+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase();
}

/** A person's mark. The shape comes from their address, so it never changes. */
export function Seal({ from }: { from: string }) {
  const { name, email } = getSenderIdentity({ from });
  const seed = [...email.toLowerCase()].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return (
    <span className="inbox-seal" data-shape={SHAPES[seed % SHAPES.length]} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DAYS_BY_NAME = 6;

/** The clock today, the weekday this week, the date before that. */
export function shortDate(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  if (date.toDateString() === now.toDateString()) return TIME.format(date);
  const days = (now.getTime() - timestamp) / 86_400_000;
  return days > 0 && days < DAYS_BY_NAME ? WEEKDAY.format(date) : DAY.format(date);
}
