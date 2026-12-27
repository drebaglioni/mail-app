import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { IpcResponse, ProposedTime } from "../../shared/types";

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short" });

/** "2–3 PM", in the user's own time zone. */
function clockRange(start: string, end: string | null): string {
  const [from, to] = [start, end].map((time) => time && CLOCK.format(new Date(time)));
  // Said once if both are in the morning, or both in the afternoon
  const half = /\s*[ap]m$/i;
  const first =
    to && half.exec(from ?? "")?.[0] === half.exec(to)?.[0] ? from?.replace(half, "") : from;
  const text = [first, to].filter(Boolean).join("–");
  // Only where AM or PM is left to say that it is a time
  return half.test(text) ? text.replace(/:00/g, "") : text;
}

/** What to say next to a time in an email. */
export function noteOn({ text, start, end, isElsewhere, event }: ProposedTime): string {
  if (event) {
    const clock = event.start && clockRange(event.start, event.end);
    return [clock, event.name].filter(Boolean).join(" ");
  }
  if (!isElsewhere) return "Free";
  // The day only if it isn't the one in the email, as with a call to Tokyo
  const day = WEEKDAY.format(new Date(start));
  const isSameDay = text.toLowerCase().includes(day.toLowerCase());
  return ["Free", !isSameDay && day, clockRange(start, end)].filter(Boolean).join(" ");
}

export const proposedTimesQuery = (emailId: string) =>
  queryOptions({
    queryKey: ["proposed-times", emailId],
    queryFn: async () => {
      const response: IpcResponse<ProposedTime[]> = await window.api.calendar.checkTimes(emailId);
      return response.success ? response.data : [];
    },
    staleTime: Infinity,
  });

/** The times to meet in an email, and what the user's calendar has then. */
export function useProposedTimes(emailId: string, isWanted: boolean): ProposedTime[] | undefined {
  const client = useQueryClient();
  const { data } = useQuery({ ...proposedTimesQuery(emailId), enabled: isWanted });
  useEffect(
    () =>
      window.api.calendar.onEventsUpdated(
        () => void client.invalidateQueries({ queryKey: ["proposed-times"] }),
      ),
    [client],
  );
  return data;
}
