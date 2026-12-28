import * as chrono from "chrono-node";
import type { ProposedTime } from "../../shared/types";
import type { CalendarEventRow } from "../db";
import { htmlToPlainText } from "../../shared/html-to-text";
import { stripQuotedContent } from "./strip-quoted-content";

type Slot = { text: string; start: Date; end: Date | null; isElsewhere: boolean };

const MEETING =
  /\b(?:availab\w*|slots?|meet(?:ings?)?|calls?|chat|(?:re)?schedul\w*|free|works?|interviews?|breakfast|lunch|dinner|coffee|drinks|catch up|demo|zoom|appointment)\b/i;
const DAY =
  /\b(?:mon|tues?|wed|thu(?:rs)?|fri|sat|sun|today|tonight|tomorrow|jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)|\d[/.]\d/i;
const CLOCK = /\d\s*[ap]\.?m\b|\d:\d\d|\bnoon\b|\bat \d/i;
// What comes right before a deadline, or a meeting that is over
const NOT_PROPOSED =
  /\b(?:by|before|until|till|due|after|since|met|was|were|had|spoke)\b[^.?!\n]{0,20}$/i;
const JOINED = /^[\s,;&]*(?:(?:or|and|also|at)\s+)*$/i;
const EVENING = /\b(?:dinner|drinks|evening|tonight)\b/i;

const LONGEST_TEXT = 6000;
const MOST_TIMES = 6;
const HOUR = 3_600_000;

function mondayAfter(date: Date): Date {
  const daysAhead = (8 - date.getDay()) % 7 || 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysAhead);
}

/**
 * The times someone proposes to meet at. Leaves out everything that is not
 * certain, because a wrong "Free" is worse than none.
 */
export function findProposedTimes(emailText: string, sentAt: Date, now: Date): Slot[] {
  const text = emailText.slice(0, LONGEST_TEXT).replace(/\bbetween (\S+) and (?=\d)/gi, "$1 to ");
  if (!MEETING.test(text) || !DAY.test(text) || !CLOCK.test(text)) return [];

  const slots: Slot[] = [];
  let previous: { start: Date; endIndex: number } | null = null;

  for (const found of chrono.parse(text, { instant: sentAt }, { forwardDate: true })) {
    if (!found.start.isCertain("hour")) continue;
    const before = text.slice(0, found.index);
    if (NOT_PROPOSED.test(before)) continue;

    // Some only make sense together with what comes before them
    let readFrom: Date | null = null;
    if (!found.start.isCertain("weekday") && !found.start.isCertain("day")) {
      // The 4 in "Tuesday at 2pm or 4pm"
      if (!previous || !JOINED.test(text.slice(previous.endIndex, found.index))) continue;
      readFrom = previous.start;
    } else if (!found.start.isCertain("day")) {
      // The Tuesday under "Times next week:"
      const week = [...before.matchAll(/\b(this|next) week\b/gi)].at(-1)?.[1].toLowerCase();
      if (week === "next") readFrom = mondayAfter(sentAt);
    }
    const { start, end }: chrono.ParsedResult = readFrom
      ? chrono.parse(found.text, { instant: readFrom }, { forwardDate: true })[0]
      : found;

    // "2:30" is in the afternoon, and dinner at 8 isn't in the morning
    const isVague = !start.isCertain("meridiem") && !end?.isCertain("meridiem");
    const isLater = isVague && Number(start.get("hour")) < (EVENING.test(text) ? 12 : 8);
    const shift = isLater ? 12 * HOUR : 0;
    const from = new Date(start.date().getTime() + shift);
    const slot: Slot = {
      text: found.text,
      start: from,
      end: end?.isCertain("hour") ? new Date(end.date().getTime() + shift) : null,
      isElsewhere:
        start.isCertain("timezoneOffset") &&
        start.get("timezoneOffset") !== -from.getTimezoneOffset(),
    };
    previous = { start: slot.start, endIndex: found.index + found.text.length };

    const isRepeated = slots.some(({ start }) => start.getTime() === slot.start.getTime());
    if (slot.start > now && !isRepeated) slots.push(slot);
  }
  return slots.slice(0, MOST_TIMES);
}

export function proposedTimesIn(body: string, sentAt: string, now: Date): Slot[] {
  return findProposedTimes(htmlToPlainText(stripQuotedContent(body)), new Date(sentAt), now);
}

function localDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

/** What the user already has at each of the times. */
export function compareWithCalendar(
  slots: Slot[],
  events: Pick<CalendarEventRow, "summary" | "startTime" | "endTime" | "isAllDay">[],
): ProposedTime[] {
  return slots.map(({ start, end, ...slot }) => {
    // Without an end, whatever starts within the hour could still be in the way
    const until = end ?? new Date(start.getTime() + HOUR);
    const inTheWay = events.filter((event) =>
      event.isAllDay
        ? event.startTime <= localDay(start) && event.endTime > localDay(start)
        : Date.parse(event.startTime) < until.getTime() &&
          Date.parse(event.endTime) > start.getTime(),
    );
    const event = inTheWay.find(({ isAllDay }) => !isAllDay) ?? inTheWay[0];
    return {
      ...slot,
      start: start.toISOString(),
      end: end?.toISOString() ?? null,
      event: event
        ? {
            name: event.summary,
            start: event.isAllDay ? null : event.startTime,
            end: event.isAllDay ? null : event.endTime,
          }
        : null,
    };
  });
}
