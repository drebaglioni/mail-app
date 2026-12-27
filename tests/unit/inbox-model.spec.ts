/**
 * What the new inbox shows where. The promise under test: mail that needs an
 * answer is always in the inbox, and nothing disappears.
 */
import { test, expect } from "@playwright/test";
import type { DashboardEmail, InboxSplit } from "../../src/shared/types";
import { INBOX_TAB_ID } from "../../src/shared/types";
import { selectAdvanceThreads, selectInbox, useAppStore } from "../../src/renderer/store";
import { keyLabelFor } from "../../src/renderer/inbox/key-email";
import {
  rulesFromWords,
  toTab as ruleTab,
  describeRules,
  summarizeRules,
} from "../../src/renderer/inbox/tab-rules";
import { parseTabRules, starterTabs } from "../../src/main/services/tab-rules";

type Analysis = NonNullable<DashboardEmail["analysis"]>;

const person: Partial<Analysis> = { needsReply: true, senderType: "person" };
const fyi: Partial<Analysis> = { needsReply: false, senderType: "person" };
const receipt: Partial<Analysis> = {
  needsReply: false,
  senderType: "automated",
  automatedCategory: "receipts",
};

function makeEmail(
  id: string,
  analysis?: Partial<Analysis>,
  overrides: Partial<DashboardEmail> = {},
): DashboardEmail {
  return {
    id,
    threadId: id,
    accountId: "work",
    subject: `Subject ${id}`,
    from: `Sender ${id} <${id}@example.com>`,
    to: "me@example.com",
    date: new Date(2026, 0, 5, 9).toISOString(),
    snippet: "",
    body: "",
    labelIds: ["INBOX"],
    ...(analysis && { analysis: { needsReply: false, reason: "", analyzedAt: 0, ...analysis } }),
    ...overrides,
  };
}

const receiptsTab: InboxSplit = {
  id: "receipts",
  accountId: "*",
  name: "Receipts",
  conditions: [{ type: "category", value: "receipts\norders" }],
  conditionLogic: "or",
  order: 0,
  exclusive: true,
};

const inbox = () => selectInbox(useAppStore.getState());
const ids = (threads: Array<{ threadId: string }>) => threads.map((t) => t.threadId).sort();

test.describe("new inbox", () => {
  test.beforeEach(() => {
    useAppStore.setState({
      ...useAppStore.getInitialState(),
      inboxDesign: "new",
      accounts: [{ id: "work", email: "me@example.com", isPrimary: true, isConnected: true }],
      currentAccountId: "work",
      splits: [receiptsTab],
      emails: [
        makeEmail("ask", person),
        makeEmail("note", fyi, { date: new Date().toISOString() }),
        makeEmail("old-note", fyi),
        makeEmail("receipt", receipt),
        makeEmail("receipt-question", { ...receipt, needsReply: true }),
        makeEmail("declined-card", { ...receipt, automatedCategory: "other", priority: "high" }),
        makeEmail("newsletter", { ...receipt, automatedCategory: "newsletters" }),
        makeEmail("new"),
      ],
    });
  });

  test("puts each email in one clear place", () => {
    const { needsYou, others, groups, tabs } = inbox();
    expect(ids(needsYou)).toEqual(["ask", "receipt-question"]);
    // Urgent automated mail and mail Exo hasn't sorted aren't folded away
    expect(ids(others)).toEqual(["declined-card", "new", "note"]);
    expect(groups.map((group) => [group.id, ids(group.threads)])).toEqual([
      ["newsletters", ["newsletter"]],
      ["older", ["old-note"]],
    ]);
    // Needing an answer keeps it in the inbox and in its tab
    expect(tabs.map((tab) => tab.count)).toEqual([2]);
  });

  test("removing a tab returns its mail to the inbox", () => {
    useAppStore.setState({ splits: [], currentSplitId: receiptsTab.id });
    const { activeTabId, groups } = inbox();
    expect(activeTabId).toBe(INBOX_TAB_ID);
    expect(ids(groups.find((group) => group.id === "receipts")?.threads ?? [])).toEqual([
      "receipt",
    ]);
  });

  test("moving by hand beats a tab's rules, both ways", () => {
    useAppStore.setState({
      splitAssignments: new Map([
        ["note", receiptsTab.id],
        ["receipt", INBOX_TAB_ID],
      ]),
      currentSplitId: receiptsTab.id,
    });
    const { tabThreads, groups } = inbox();
    expect(ids(tabThreads)).toEqual(["note", "receipt-question"]);
    expect(groups.map((group) => group.id)).toEqual(["newsletters", "receipts", "older"]);
  });

  test("after the last person, the next email is not the next newsletter", () => {
    useAppStore.setState({ selectedThreadId: "ask", splits: [] });
    expect(ids(selectAdvanceThreads(useAppStore.getState()))).toEqual(["ask", "receipt-question"]);
    useAppStore.setState({ selectedThreadId: "note" });
    expect(ids(selectAdvanceThreads(useAppStore.getState()))).toContain("declined-card");
  });
});

test.describe("key emails", () => {
  // A Monday
  const now = new Date(2026, 0, 5, 12);
  const label = (snippet: string, sentAt = now) =>
    keyLabelFor(makeEmail("x", person, { snippet, date: sentAt.toISOString() }), now)?.text ?? null;
  const yesterday = new Date(2026, 0, 4, 12);

  test("reads a deadline from the day the email was sent", () => {
    expect(label("Can you reply by EOD?")).toBe("Today");
    expect(label("I need this by tomorrow", yesterday)).toBe("Today");
    expect(label("Can you reply by EOD?", yesterday)).toBe("Overdue");
    expect(label("Please send it before Tuesday")).toBe("Tomorrow");
    expect(label("Please countersign the contract")).toBe("Sign");
  });

  test("leaves ordinary mail alone", () => {
    expect(label("Lunch today was great")).toBeNull();
    expect(label("Due next Tuesday")).toBeNull();
    expect(label("Our agreement covers this")).toBeNull();
    expect(label("Reply by EOD", new Date(2025, 11, 1))).toBeNull();
  });
});

test.describe("tab rules", () => {
  test("drops rules that would swallow the inbox", () => {
    const rules = parseTabRules(
      '```json\n{"name":"Trips","senders":["delta.com","*","a"],"subjects":["itinerary","re"],"categories":["travel","people"]}\n```',
    );
    expect(rules).toEqual({
      name: "Trips",
      conditions: [
        { type: "from", value: "delta.com" },
        { type: "subject", value: "itinerary" },
        { type: "category", value: "travel" },
      ],
    });
    expect(() => parseTabRules('{"name":"All","senders":["*"]}')).toThrow();
  });

  test("falls back to the description's own words", () => {
    const rules = rulesFromWords("anything about invoices or contracts");
    expect(rules?.name).toBe("Invoices");
    expect(describeRules(rules?.conditions ?? [])).toEqual([
      "From invoices, contracts",
      "Subject mentions “invoices”, “contracts”",
    ]);
    expect(rulesFromWords("all my mail")).toBeNull();
  });

  test("says a rule that leaves mail out as such", () => {
    expect(
      summarizeRules({
        conditionLogic: "and",
        conditions: [
          { type: "from", value: "github.com" },
          { type: "subject", value: "merged", negate: true },
        ],
      }),
    ).toBe("From github.com, and subject doesn’t mention “merged”");
  });

  test("starter tabs give way to the user's own", () => {
    const own = { ...ruleTab({ name: " receipts ", conditions: [] }, 0), id: "mine" };
    expect(starterTabs([own]).map((tab) => tab.name)).toEqual(["Travel"]);
  });
});
