import type { DashboardEmail } from "../../shared/types";

type GmailSearchHit = DashboardEmail & { accountId: string };

type GmailSearchOutcome =
  | { ok: true; emails: GmailSearchHit[]; nextPageToken: string | null }
  | { ok: false; error: string };

export function mergeUniqueById<T extends DashboardEmail>(lists: T[][]): T[] {
  const seen = new Map<string, T>();
  for (const list of lists) {
    for (const email of list) {
      if (!seen.has(email.id)) seen.set(email.id, email);
    }
  }
  return Array.from(seen.values());
}

async function searchAccount(
  query: string,
  accountId: string,
  maxResults: number,
): Promise<GmailSearchOutcome> {
  try {
    const response = await window.api.emails.searchRemote(query, accountId, maxResults);
    if (!response.success) {
      return { ok: false, error: response.error || "Gmail search failed" };
    }
    return {
      ok: true,
      emails: response.data.emails.map((e: DashboardEmail) => ({
        ...e,
        accountId: e.accountId ?? accountId,
      })),
      nextPageToken: response.data.nextPageToken ?? null,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Gmail search failed" };
  }
}

/**
 * Search Gmail across every given account and merge the hits. Fails only when
 * every account fails, so one disconnected account doesn't hide the others.
 *
 * Page tokens are per-account, so nextPageToken is only returned when searching
 * a single account.
 */
export async function searchGmail(
  query: string,
  accountIds: string[],
  maxResults: number,
): Promise<GmailSearchOutcome> {
  const outcomes = await Promise.all(accountIds.map((id) => searchAccount(query, id, maxResults)));
  const successes = outcomes.filter((o): o is Extract<GmailSearchOutcome, { ok: true }> => o.ok);
  if (successes.length === 0) {
    return outcomes[0] ?? { ok: false, error: "No connected accounts" };
  }
  return {
    ok: true,
    emails: mergeUniqueById(successes.map((s) => s.emails)),
    nextPageToken: accountIds.length === 1 ? successes[0].nextPageToken : null,
  };
}
