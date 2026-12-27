import type { EmailThread } from "../store";
import type { DashboardEmail } from "../../shared/types";

/** Why an email stands out, and which color it gets. */
export type KeyLabel = {
  text: "Overdue" | "Due today" | "Due tomorrow" | "To sign";
  tone: "due" | "sign";
};

// More than a few and nothing stands out.
const MAX_KEY_EMAILS = 3;
// After this a missed date is old news, not a reason to interrupt.
const OVERDUE_DAYS = 3;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DEADLINE = new RegExp(
  String.raw`\b(?:by|due|before|deadline)\b(?:(?!\bnext\b)[^.?!\n]){0,24}?\b(today|tonight|eod|cob|end of (?:the )?day|tomorrow|${WEEKDAYS.join("|")})\b`,
  "i",
);
const PAPER = /\b(contract|agreement|nda|lease|offer letter|term sheet)\b/i;
const SIGN = /\b(sign|signed|signing|signature|countersign)\b/i;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// Counted from the day the email was sent: "by tomorrow" in yesterday's email
// means today.
function daysUntilDue(text: string, sentAt: Date, now: Date): number | null {
  const day = DEADLINE.exec(text)?.[1].toLowerCase();
  if (!day) return null;

  const due = startOfDay(sentAt);
  const weekday = WEEKDAYS.indexOf(day);
  if (weekday !== -1) due.setDate(due.getDate() + ((weekday - due.getDay() + 7) % 7));
  else if (day === "tomorrow") due.setDate(due.getDate() + 1);

  // Rounded because a day is 23 or 25 hours long when the clocks change
  return Math.round((due.getTime() - startOfDay(now).getTime()) / 86_400_000);
}

export function keyLabelFor(
  email: Pick<DashboardEmail, "subject" | "snippet" | "date" | "analysis">,
  now: Date,
): KeyLabel | null {
  const { subject, snippet, analysis } = email;
  const text = [subject, snippet, analysis?.reason, analysis?.ask].filter(Boolean).join("\n");

  const days = daysUntilDue(text, new Date(email.date), now);
  if (days !== null && days < 0 && days >= -OVERDUE_DAYS) return { text: "Overdue", tone: "due" };
  if (days === 0) return { text: "Due today", tone: "due" };
  if (days === 1) return { text: "Due tomorrow", tone: "due" };

  if (PAPER.test(text) && SIGN.test(text)) return { text: "To sign", tone: "sign" };
  return null;
}

const RANK: Record<KeyLabel["text"], number> = {
  Overdue: 0,
  "Due today": 1,
  "Due tomorrow": 2,
  "To sign": 3,
};

/** The few emails worth a color of their own, most pressing first. */
export function pickKeyEmails(threads: EmailThread[], now: Date): Map<string, KeyLabel> {
  const labeled = threads.flatMap((thread): [string, KeyLabel][] => {
    const label = keyLabelFor(thread.latestReceivedEmail, now);
    return label ? [[thread.threadId, label]] : [];
  });
  return new Map(
    labeled.sort(([, a], [, b]) => RANK[a.text] - RANK[b.text]).slice(0, MAX_KEY_EMAILS),
  );
}
