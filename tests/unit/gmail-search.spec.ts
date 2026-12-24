/**
 * Unit tests for searchGmail — the fan-out used by the search dropdown, the
 * full results view, and its retry button.
 */
import { test, expect } from "@playwright/test";
import { searchGmail } from "../../src/renderer/utils/gmail-search";

type RemoteResponse =
  | { success: true; data: { emails: Array<{ id: string }>; nextPageToken?: string } }
  | { success: false; error: string };

function mockGmail(byAccount: Record<string, RemoteResponse>): void {
  Object.assign(globalThis, {
    window: {
      api: {
        emails: {
          searchRemote: (_query: string, accountId: string) =>
            Promise.resolve(byAccount[accountId]),
        },
      },
    },
  });
}

test.describe("searchGmail", () => {
  test.afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  test("merges every account and tags hits with the account they came from", async () => {
    mockGmail({
      work: { success: true, data: { emails: [{ id: "w1" }], nextPageToken: "next" } },
      home: { success: true, data: { emails: [{ id: "h1" }] } },
    });

    expect(await searchGmail("lunch", ["work", "home"], 20)).toEqual({
      ok: true,
      emails: [
        { id: "w1", accountId: "work" },
        { id: "h1", accountId: "home" },
      ],
      nextPageToken: null,
    });
  });

  test("keeps the page token when searching one account", async () => {
    mockGmail({ work: { success: true, data: { emails: [], nextPageToken: "next" } } });

    expect(await searchGmail("lunch", ["work"], 20)).toMatchObject({ nextPageToken: "next" });
  });

  test("one failing account does not hide the others", async () => {
    mockGmail({
      work: { success: false, error: "Account not connected" },
      home: { success: true, data: { emails: [{ id: "h1" }] } },
    });

    expect(await searchGmail("lunch", ["work", "home"], 20)).toMatchObject({
      ok: true,
      emails: [{ id: "h1" }],
    });
  });

  test("reports the error when every account fails", async () => {
    mockGmail({ work: { success: false, error: "Account not connected" } });

    expect(await searchGmail("lunch", ["work"], 20)).toEqual({
      ok: false,
      error: "Account not connected",
    });
  });
});
