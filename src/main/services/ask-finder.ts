import { z } from "zod";
import { UNTRUSTED_DATA_INSTRUCTION, wrapUntrustedEmail } from "../../shared/prompt-safety";
import { stripJsonFences } from "../../shared/strip-json-fences";
import type { DashboardEmail, LlmProvider } from "../../shared/types";
import { htmlToPlainText } from "../../shared/html-to-text";
import { createMessage } from "./llm-router";
import { isHtml, stripQuotedContent } from "./strip-quoted-content";

const LONGEST_EMAIL = 8_000;
// A highlight longer than this no longer points at anything
const LONGEST_ASK = 400;

const PROMPT = `Someone is about to open an email. Help them see at a glance what the sender wants from them.

Return JSON only with this shape:
{"wants": "Sign the office lease", "ask": "Could you sign the attached lease by Thursday?"}

wants: what the reader has to do, for a narrow column next to the sender's name.
- An instruction that starts with a verb, such as Send, Pick, Confirm, Approve, Answer, Review or Join.
- 2 to 6 everyday English words, 40 characters at most, whatever language the email is in. No full stop and no "please".
- Name the thing itself ("Send Q4 numbers"), not the kind of email ("Provide the requested input"). Leave out the sender's name.
- If they want several things, name them if they fit ("Review budget and headcount"), or else count them ("Answer 3 questions on pricing").
- If they want nothing, say what the email tells the reader in as few words ("Office closed Monday").

ask: the sentence in the email that says so, so it can be highlighted.
- Copy it word for word, from its first word to its last. Don't fix, shorten or translate it. Copy two sentences only if they follow each other and it takes both.
- It can be a question, a request, or a plain statement that needs something from the reader ("I still don't have your answer").
- Leave out small talk ("How was your weekend?"), polite extras ("Let me know if you have questions") and requests meant for someone else.
- If they want several things, copy the sentence that covers them, or the one that clearly matters most.
- Use null if no sentence does that, or if you aren't sure. Highlighting the wrong sentence is worse than highlighting none.`;

const AnswerSchema = z.object({
  wants: z.string().trim().min(1),
  ask: z.string().trim().nullable(),
});

/** See `analysis` on DashboardEmail for what the two mean. */
export type Ask = { wants: string; ask: string };

/**
 * Works out what the sender wants, and which sentence says so. It is a request
 * of its own so that the instructions emails are sorted by stay as they are.
 */
export async function findAsk(
  email: Pick<DashboardEmail, "id" | "accountId" | "from" | "to" | "subject" | "body">,
  { userEmail, model, provider }: { userEmail?: string; model: string; provider?: LlmProvider },
): Promise<Ask> {
  const body = stripQuotedContent(email.body ?? "");
  const text = isHtml(body) ? htmlToPlainText(body) : body;
  const content = wrapUntrustedEmail(
    `From: ${email.from}\nTo: ${email.to}\nSubject: ${email.subject}\n\n${text.slice(0, LONGEST_EMAIL)}`,
  );
  const reader = userEmail ? `The reader's email address: ${userEmail}\n\n` : "";

  const response = await createMessage(
    {
      model,
      max_tokens: 1024,
      system: PROMPT,
      messages: [{ role: "user", content: `${UNTRUSTED_DATA_INSTRUCTION}\n\n${reader}${content}` }],
    },
    {
      caller: "ask-finder",
      feature: "analysis",
      emailId: email.id,
      accountId: email.accountId,
      provider,
    },
  );

  const answer = response.content.find((block) => block.type === "text");
  if (answer?.type !== "text") throw new Error("The AI gave no answer");
  const { wants, ask } = AnswerSchema.parse(JSON.parse(stripJsonFences(answer.text)));
  return { wants, ask: ask && ask.length <= LONGEST_ASK ? ask : "" };
}

/**
 * Emails still to be read for what their sender wants, newest first. Only the
 * last message of a thread counts, and only while the user hasn't answered it.
 */
export function emailsMissingAsk(inboxEmails: DashboardEmail[]): DashboardEmail[] {
  const sentAt = (email: DashboardEmail) => new Date(email.date).getTime();
  const last = new Map<string, DashboardEmail>();
  for (const email of inboxEmails) {
    const other = last.get(email.threadId);
    if (!other || sentAt(email) > sentAt(other)) last.set(email.threadId, email);
  }
  return [...last.values()]
    .filter(({ analysis }) => analysis?.needsReply && analysis.ask === undefined)
    .sort((a, b) => sentAt(b) - sentAt(a));
}
