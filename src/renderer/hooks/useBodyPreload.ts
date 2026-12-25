import { useEffect } from "react";
import type { EmailThread } from "../store";
import type { DashboardEmail, IpcResponse } from "../../shared/types";
import { bufferUpdateEmails } from "./useSyncBuffer";

const SETTLE_MS = 80;

/**
 * Loads message bodies for threads the user is likely to open next.
 *
 * The inbox loads without bodies, and opening a thread fetches its own. Loading
 * the ones near the selection and on screen ahead of time makes opening them
 * instant, without holding every message in the inbox in memory.
 */
export function useBodyPreload(threads: EmailThread[]): void {
  const missingIds = threads
    .flatMap((thread) => thread.emails)
    .filter((email) => !email.body)
    .map((email) => email.id)
    .join(",");

  useEffect(() => {
    if (!missingIds) return;
    // Wait for scrolling to settle so rows that fly past aren't loaded.
    const timer = setTimeout(async () => {
      const response: IpcResponse<Array<Pick<DashboardEmail, "id" | "body">>> =
        await window.api.sync.prefetchBodies(missingIds.split(","));
      if (!response.success) {
        console.error("Body preload failed:", response.error);
        return;
      }
      bufferUpdateEmails(
        response.data
          // Skip messages that really are empty: storing "" would change nothing
          // but still re-render the list.
          .filter(({ body }) => body)
          .map(({ id, body }) => ({ emailId: id, changes: { body } })),
      );
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [missingIds]);
}
