/**
 * What the sender wants, and which sentence says so. The AI is imitated here;
 * the promise under test is what Exo asks it, and what Exo does with the answer.
 */
import { test, expect } from "@playwright/test";
import { emailsMissingAsk, findAsk } from "../../src/main/services/ask-finder";
import { _setClientForTesting } from "../../src/main/services/llm-service";
import type { DashboardEmail } from "../../src/shared/types";
import {
  MockAnthropic,
  getCapturedRequests,
  mockAnthropicResponse,
  resetAnthropicMock,
} from "../mocks/anthropic-api-mock";

function makeEmail(overrides: Partial<DashboardEmail> = {}): DashboardEmail {
  return {
    id: "e1",
    threadId: "t1",
    from: "Ana <ana@example.com>",
    to: "me@example.com",
    subject: "Lease",
    date: "2026-01-05T09:00:00Z",
    body: "Could you sign the lease by Thursday?",
    analysis: { needsReply: true, reason: "Asks for a signature", analyzedAt: 1 },
    ...overrides,
  };
}

const ask = (overrides?: Partial<DashboardEmail>) =>
  findAsk(makeEmail(overrides), { userEmail: "me@example.com", model: "any" });

test.describe("findAsk", () => {
  test.beforeEach(() => {
    resetAnthropicMock();
    _setClientForTesting(new MockAnthropic());
  });

  test.afterEach(() => _setClientForTesting(null));

  test("shows the AI what is new in the email, as text", async () => {
    mockAnthropicResponse({
      text: '```json\n{"wants": "Needs your signature", "ask": "Could you sign it?"}\n```',
    });
    const body =
      "<div>Caf&eacute; lease is ready.<br>Could you <b>sign</b> it?</div>" +
      '<div class="gmail_quote"><blockquote>Can you call the bank?</blockquote></div>';
    expect(await ask({ body })).toEqual({
      wants: "Needs your signature",
      ask: "Could you sign it?",
    });

    const sent = JSON.stringify(getCapturedRequests()[0].messages);
    expect(sent).toContain("Café lease is ready.\\nCould you sign it?");
    expect(sent).toContain("The reader's email address: me@example.com");
    expect(sent).not.toContain("call the bank");
  });

  test("highlights nothing when no sentence stands out, or the answer is half the email", async () => {
    mockAnthropicResponse({ text: '{"wants": "Has three questions", "ask": null}' });
    expect(await ask()).toEqual({ wants: "Has three questions", ask: "" });

    mockAnthropicResponse({ text: JSON.stringify({ wants: "Wants help", ask: "a ".repeat(300) }) });
    expect(await ask()).toEqual({ wants: "Wants help", ask: "" });
  });

  test("an unusable answer is an error, so that Exo asks again later", async () => {
    for (const text of ["I can't tell.", '{"wants": "", "ask": null}', '{"ask": "Sign it?"}']) {
      mockAnthropicResponse({ text });
      await expect(ask()).rejects.toThrow();
    }
  });
});

test("catching up goes by who is still waiting, newest first", () => {
  const noAnswer = { needsReply: true, reason: "", analyzedAt: 1 };
  const email = (id: string, day: number, analysis: DashboardEmail["analysis"], threadId = id) =>
    makeEmail({ id, threadId, date: new Date(2026, 0, day).toISOString(), analysis });

  const missing = emailsMissingAsk([
    email("older", 1, noAnswer),
    email("newer", 3, noAnswer),
    email("known", 4, { ...noAnswer, wants: "Has three questions", ask: "" }),
    email("no-reply-needed", 5, { ...noAnswer, needsReply: false }),
    email("answered", 1, noAnswer, "answered"),
    email("my-answer", 2, undefined, "answered"),
  ]);
  expect(missing.map((e) => e.id)).toEqual(["newer", "older"]);
});
