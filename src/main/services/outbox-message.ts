import { readFile } from "fs/promises";
import type { ComposeAttachment, SendMessageOptions } from "../../shared/types";
import { getEmailsByThread } from "../db";
import { extractThreadNames, formatAddressesWithNames } from "../utils/address-formatting";
import type { OutboxMessage } from "./outbox-service";

/** The file can be moved or changed before the email goes out. */
async function withContent({ path, ...file }: ComposeAttachment): Promise<ComposeAttachment> {
  if (!path) return file;
  try {
    return { ...file, content: (await readFile(path)).toString("base64") };
  } catch {
    throw new Error(`Couldn’t read ${file.filename}`);
  }
}

/** Everything it takes to send this email later, whatever has changed by then. */
export async function toOutboxMessage(
  options: SendMessageOptions & { accountId: string },
): Promise<OutboxMessage> {
  const { accountId, threadId, attachments } = options;
  const names = {
    ...(threadId ? extractThreadNames(getEmailsByThread(threadId, accountId)) : {}),
    ...options.recipientNames,
  };
  const withNames = (addresses: string[]) => formatAddressesWithNames(addresses, names);
  return {
    accountId,
    type: threadId ? "reply" : "send",
    threadId,
    from: options.from,
    to: withNames(options.to),
    cc: options.cc && withNames(options.cc),
    bcc: options.bcc && withNames(options.bcc),
    subject: options.subject,
    bodyHtml: options.bodyHtml ?? "",
    bodyText: options.bodyText,
    inReplyTo: options.inReplyTo,
    references: options.references,
    attachments: attachments && (await Promise.all(attachments.map(withContent))),
  };
}
