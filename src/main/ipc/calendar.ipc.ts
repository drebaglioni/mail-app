import { ipcMain, BrowserWindow } from "electron";
import { findAllCalendarAccounts } from "../../extensions/mail-ext-calendar/src/google-calendar-client";
import {
  getBusyCalendarEvents,
  getCalendarEventsForDate,
  getAllCalendarSyncStates,
  getEmail,
  setCalendarVisibility,
  getAccounts,
  type CalendarEventRow,
} from "../db";
import { generateEventsForDate } from "../../extensions/mail-ext-calendar/src/demo-data";
import type { IpcResponse, ProposedTime } from "../../shared/types";
import { DEMO_INBOX_EMAILS } from "../demo/fake-inbox";
import { calendarSyncService } from "../services/calendar-sync";
import { compareWithCalendar, proposedTimesIn } from "../services/proposed-times";
import { createLogger } from "../services/logger";

const log = createLogger("calendar-ipc");

const useFakeData = process.env.EXO_TEST_MODE === "true" || process.env.EXO_DEMO_MODE === "true";

/** Map DB rows to the shape the renderer expects. */
function rowsToEvents(rows: CalendarEventRow[]) {
  return rows.map((r) => ({
    id: r.id,
    summary: r.summary,
    start: r.startTime,
    end: r.endTime,
    isAllDay: r.isAllDay,
    calendarName: r.calendarName,
    calendarColor: r.calendarColor,
    status: r.status,
    location: r.location,
    htmlLink: r.htmlLink,
    isFree: r.isFree,
  }));
}

export function registerCalendarIpc(): void {
  // Read events from local DB — instant response
  ipcMain.handle("calendar:get-events", async (_event, { date }: { date: string }) => {
    try {
      const accountIds = await findAllCalendarAccounts();
      if (accountIds.length === 0) {
        return { success: true, events: [], hasCalendarAccess: false };
      }

      const syncStates = getAllCalendarSyncStates();
      const hasSynced = syncStates.length > 0;
      const rows = getCalendarEventsForDate(date);
      // Filter to only events from accounts that currently have calendar scope
      const accountSet = new Set(accountIds);
      const filtered = rows.filter((r) => accountSet.has(r.accountId));
      return { success: true, events: rowsToEvents(filtered), hasCalendarAccess: true, hasSynced };
    } catch (error) {
      log.error({ err: error }, "[Calendar IPC] Failed to fetch events");
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
        events: [],
        hasCalendarAccess: false,
      };
    }
  });

  // Get all calendars with visibility info (for settings UI)
  ipcMain.handle("calendar:get-calendars", async () => {
    try {
      const syncStates = getAllCalendarSyncStates();
      const accounts = getAccounts();
      const accountMap: Record<string, string> = {};
      for (const a of accounts) {
        accountMap[a.id] = a.email;
      }
      return {
        success: true,
        calendars: syncStates.map((s) => ({
          accountId: s.accountId,
          calendarId: s.calendarId,
          calendarName: s.calendarName,
          calendarColor: s.calendarColor,
          visible: s.visible,
        })),
        accountEmails: accountMap,
      };
    } catch (error) {
      log.error({ err: error }, "[Calendar IPC] Failed to get calendars");
      return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
    }
  });

  // Toggle calendar visibility
  ipcMain.handle(
    "calendar:set-visibility",
    async (
      _event,
      {
        accountId,
        calendarId,
        visible,
      }: { accountId: string; calendarId: string; visible: boolean },
    ) => {
      try {
        setCalendarVisibility(accountId, calendarId, visible);
        // Notify renderer so sidebar updates immediately
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send("calendar:events-updated");
        }
        return { success: true };
      } catch (error) {
        log.error({ err: error }, "[Calendar IPC] Failed to set visibility");
        return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
      }
    },
  );

  // What the user has in their calendar at the times an email proposes
  ipcMain.handle(
    "calendar:check-times",
    async (_event, { emailId }: { emailId: string }): Promise<IpcResponse<ProposedTime[]>> => {
      try {
        const email = useFakeData
          ? DEMO_INBOX_EMAILS.find(({ id }) => id === emailId)
          : getEmail(emailId);
        const slots = email?.body ? proposedTimesIn(email.body, email.date, new Date()) : [];
        if (slots.length === 0) return { success: true, data: [] };
        if (useFakeData) {
          const events = slots
            .flatMap(({ start }) => generateEventsForDate(start.toISOString().slice(0, 10)))
            .map(({ start, end, ...event }) => ({ ...event, startTime: start, endTime: end }));
          return { success: true, data: compareWithCalendar(slots, events) };
        }

        // Without a calendar, "Free" would only mean that Exo doesn't know
        const accountIds = await findAllCalendarAccounts();
        const isSynced = getAllCalendarSyncStates().some(({ accountId }) =>
          accountIds.includes(accountId),
        );
        if (!isSynced) return { success: true, data: [] };
        const starts = slots.map(({ start }) => start.getTime());
        const events = getBusyCalendarEvents(
          new Date(Math.min(...starts)),
          new Date(Math.max(...starts)),
        ).filter(({ accountId }) => accountIds.includes(accountId));
        return { success: true, data: compareWithCalendar(slots, events) };
      } catch (error) {
        log.error({ err: error }, "[Calendar IPC] Failed to check times");
        return { success: false, error: error instanceof Error ? error.message : "Unknown error" };
      }
    },
  );

  ipcMain.handle("calendar:check-access", async () => {
    try {
      const accountIds = await findAllCalendarAccounts();
      return { hasAccess: accountIds.length > 0 };
    } catch {
      return { hasAccess: false };
    }
  });

  // Push updates to renderer when background sync finds changes
  calendarSyncService.onEventsUpdated(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("calendar:events-updated");
    }
  });

  // Start background calendar sync
  calendarSyncService.startSync().catch((err) => {
    log.error({ err: err }, "[Calendar IPC] Failed to start calendar sync");
  });
}
