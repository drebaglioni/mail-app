import { z } from "zod";
import type { ProxyContext } from "./types";

const HeaderSchema = z.object({ subject: z.string(), from: z.string() });
const MOST_NAMED = 3;
const LIST = new Intl.ListFormat("en");

async function describeEmail(id: string, accountId: string, ctx: ProxyContext): Promise<string> {
  // A search of Gmail can turn up mail that Exo doesn't hold
  const email = (await ctx.db("getEmail", id)) ?? (await ctx.gmail("readEmail", accountId, id));
  if (!email) throw new Error(`Email not found: ${id}`);
  const { subject, from } = HeaderSchema.parse(email);
  const name = from.split("<")[0].replaceAll('"', "").trim();
  return `“${subject || "No subject"}” from ${name || from}`;
}

/** Emails the way the user knows them, so they can tell what a yes would change. */
export async function describeEmails(
  ids: string[],
  accountId: string,
  ctx: ProxyContext,
): Promise<string> {
  const named = LIST.format(
    await Promise.all(ids.slice(0, MOST_NAMED).map((id) => describeEmail(id, accountId, ctx))),
  );
  return ids.length > MOST_NAMED ? `${ids.length} emails, including ${named}` : named;
}
