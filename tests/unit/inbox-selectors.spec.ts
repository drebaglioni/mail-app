/**
 * Tests for the shared inbox selectors, run against the real store.
 */
import { test, expect } from "@playwright/test";
import type { DashboardEmail } from "../../src/shared/types";
import {
  selectSplitFilteredThreads,
  selectThreadedEmails,
  useAppStore,
} from "../../src/renderer/store";

function makeEmail(id: string, threadId: string, minute: number): DashboardEmail {
  return {
    id,
    threadId,
    accountId: "work",
    subject: `Subject ${threadId}`,
    from: `Sender ${id} <${id}@example.com>`,
    to: "me@example.com",
    date: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    snippet: "",
    body: "",
    labelIds: ["INBOX", "UNREAD"],
  };
}

const threadsNow = () => selectThreadedEmails(useAppStore.getState()).chronologicalThreads;

test.describe("inbox selectors", () => {
  test.beforeEach(() => {
    useAppStore.setState({
      accounts: [{ id: "work", email: "me@example.com", isPrimary: true, isConnected: true }],
      currentAccountId: "work",
      emails: [
        makeEmail("a1", "a", 1),
        makeEmail("b1", "b", 2),
        makeEmail("a2", "a", 3),
        makeEmail("c1", "c", 4),
      ],
    });
  });

  test("changes unrelated to the inbox do not recompute it", () => {
    const before = selectSplitFilteredThreads(useAppStore.getState());
    useAppStore.setState({ isAnalyzing: true, selectedThreadId: "b" });
    expect(selectSplitFilteredThreads(useAppStore.getState())).toBe(before);
  });

  test("changing one email rebuilds its thread and reuses the rest", () => {
    const [c, a, b] = threadsNow();

    useAppStore.getState().updateEmail("a1", { labelIds: ["INBOX"] });
    useAppStore.getState().updateEmail("a2", { labelIds: ["INBOX"] });

    const [c2, aAfter, b2] = threadsNow();
    expect(c2).toBe(c);
    expect(b2).toBe(b);
    expect(aAfter).not.toBe(a);
    expect(aAfter).toMatchObject({ threadId: "a", isUnread: false });
  });

  test("a reply arriving in a thread moves it to the top", () => {
    threadsNow();
    useAppStore.getState().addEmails([makeEmail("b2", "b", 5)]);

    const threads = threadsNow();
    expect(threads.map((t) => t.threadId)).toEqual(["b", "c", "a"]);
    expect(threads[0].emails.map((e) => e.id)).toEqual(["b1", "b2"]);
  });

  test("adding emails that are already there changes only what differs", () => {
    const analysis = { needsReply: true, reason: "Asks a question", analyzedAt: 1 };
    const { updateEmail, addEmails } = useAppStore.getState();
    updateEmail("a1", { body: "Hi", analysis });
    const before = useAppStore.getState().emails;

    // Opening a conversation brings in new copies of its emails
    addEmails(structuredClone(before.slice(0, 1)));
    expect(useAppStore.getState().emails).toBe(before);

    addEmails([{ ...makeEmail("a1", "a", 1), subject: "Renamed" }]);
    expect(useAppStore.getState().emails[0]).toMatchObject({
      subject: "Renamed",
      body: "Hi",
      analysis,
    });
  });

  test("removing the first email of a thread leaves the rest of it", () => {
    threadsNow();
    useAppStore.getState().removeEmails(["a1"]);

    const a = threadsNow().find((t) => t.threadId === "a");
    expect(a?.emails.map((e) => e.id)).toEqual(["a2"]);
  });

  test("learning the user's address re-evaluates who replied last", () => {
    const sent = { ...makeEmail("b2", "b", 5), from: "Me <new@example.com>" };
    useAppStore.getState().addEmails([sent]);
    expect(threadsNow().find((t) => t.threadId === "b")?.userReplied).toBe(false);

    useAppStore.setState({
      accounts: [{ id: "work", email: "new@example.com", isPrimary: true, isConnected: true }],
    });
    expect(threadsNow().find((t) => t.threadId === "b")?.userReplied).toBe(true);
  });
});
