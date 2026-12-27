import { useState } from "react";
import { MenuItem } from "./Menu";

/** Tomorrow at nine, the way a date and time field writes it. */
function tomorrowAtNine(): string {
  const date = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T09:00`;
}

/** Likely times to pick from in a menu, then a field for any other. */
export function TimeChoices({
  times,
  verb,
  onChoose,
}: {
  times: Array<{ label: string; when?: string; at: number }>;
  verb: string;
  onChoose: (at: number) => void;
}) {
  const [other, setOther] = useState(tomorrowAtNine);
  const otherAt = new Date(other).getTime();

  return (
    <>
      {times.map(({ label, when, at }) => (
        <MenuItem key={label} hint={when} onClick={() => onChoose(at)}>
          {label}
        </MenuItem>
      ))}
      <hr />
      <input
        type="datetime-local"
        aria-label="Another time"
        value={other}
        onChange={(e) => setOther(e.target.value)}
        // Setting a time isn't choosing an item, so the menu stays open
        onClick={(e) => e.stopPropagation()}
      />
      <MenuItem isDisabled={!(otherAt > Date.now())} onClick={() => onChoose(otherAt)}>
        {verb} at that time
      </MenuItem>
    </>
  );
}
