import { useState } from "react";
import { formatSnoozeTime, parseSnoozeText } from "../components/SnoozeMenu";
import { MenuItem } from "./Menu";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/** The times someone is likely to want, soonest first and each of them once. */
export function likelyTimes(now = new Date()): Array<{ day: string; at: Date }> {
  const inDays = (days: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  const weekday = now.getDay();
  const hour = now.getHours();

  const times = [{ day: "Tomorrow", at: inDays(1, 9) }];
  if (hour < 20) times.unshift({ day: "Today", at: inDays(0, hour < 14 ? 17 : hour + 3) });
  // Friday and Sunday already have these as tomorrow
  if (weekday >= 1 && weekday <= 4) {
    const saturday = inDays(6 - weekday, 9);
    times.push({ day: WEEKDAY.format(saturday), at: saturday });
  }
  if (weekday !== 0) {
    const monday = inDays(8 - weekday, 9);
    times.push({ day: WEEKDAY.format(monday), at: monday });
  }
  return times;
}

/** The inside of a menu that asks when: type a time, or pick a likely one. */
export function TimeMenu({ onChoose }: { onChoose: (at: number) => void }) {
  const [typed, setTyped] = useState("");
  const parsed = parseSnoozeText(typed);
  const at = parsed !== null && parsed > Date.now() ? parsed : null;

  return (
    <>
      <input
        autoFocus
        aria-label="Time"
        placeholder="Friday 3pm"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        // Typing a time isn't choosing an item, so the menu stays open
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || at === null) return;
          e.preventDefault();
          e.currentTarget.closest('[role="menu"]')?.querySelector("button")?.click();
        }}
      />
      {typed.trim() === "" ? (
        likelyTimes().map(({ day, at }) => (
          <MenuItem key={day} hint={TIME.format(at)} onClick={() => onChoose(at.getTime())}>
            {day}
          </MenuItem>
        ))
      ) : at !== null ? (
        <MenuItem onClick={() => onChoose(at)}>{formatSnoozeTime(at)}</MenuItem>
      ) : (
        <p>Not a time</p>
      )}
    </>
  );
}
