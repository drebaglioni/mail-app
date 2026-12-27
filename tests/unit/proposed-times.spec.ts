import { test, expect } from "@playwright/test";
import { compareWithCalendar, findProposedTimes } from "../../src/main/services/proposed-times";

// A Monday
const SENT = new Date("2026-12-28T15:00:00Z");

function find(text: string, now = SENT): string[] {
  return findProposedTimes(text, SENT, now).map(({ start, end }) =>
    [start, end].map((date) => date?.toISOString().slice(0, 16) ?? "").join(" "),
  );
}

test.describe("findProposedTimes", () => {
  test("reads a list of slots, their time zone, and which week they are in", () => {
    const text = "Available slots next week:\n- Tuesday 2pm-3pm PT\n- Thursday 10am-11am PT";
    expect(find(text)).toEqual([
      "2027-01-05T22:00 2027-01-05T23:00",
      "2027-01-07T18:00 2027-01-07T19:00",
    ]);
  });

  test("gives a second time the day of the first", () => {
    expect(find("Are you free Wednesday at 2pm ET or 4pm ET?")).toEqual([
      "2026-12-30T19:00 ",
      "2026-12-30T21:00 ",
    ]);
  });

  test("leaves out deadlines, times without a day, and days without a time", () => {
    expect(find("Can we meet? I need the slides by Friday at 5pm.")).toEqual([]);
    expect(find("Does 3pm UTC work for a call?")).toEqual([]);
    expect(find("Let's have lunch on Friday.")).toEqual([]);
  });

  test("leaves out what has passed, and emails that aren't about meeting", () => {
    expect(find("Free tomorrow at 2pm UTC?", new Date("2027-01-10T00:00:00Z"))).toEqual([]);
    expect(find("The site went down on Tuesday at 2pm UTC.")).toEqual([]);
  });
});

test.describe("compareWithCalendar", () => {
  const slot = { start: new Date("2026-12-29T22:00:00Z"), end: new Date("2026-12-29T23:00:00Z") };
  const event = { summary: "Standup", isAllDay: false };

  test("names what is in the way, whatever time zone it is stored in", () => {
    const startTime = "2026-12-29T14:30:00-08:00";
    const endTime = "2026-12-29T15:00:00-08:00";
    const [{ event: found }] = compareWithCalendar([slot], [{ ...event, startTime, endTime }]);
    expect(found).toEqual({ name: "Standup", start: startTime, end: endTime });
  });

  test("lets a meeting end right when the next one starts", () => {
    const startTime = "2026-12-29T21:00:00Z";
    const endTime = "2026-12-29T22:00:00Z";
    const [{ event: found }] = compareWithCalendar([slot], [{ ...event, startTime, endTime }]);
    expect(found).toBeNull();
  });
});
