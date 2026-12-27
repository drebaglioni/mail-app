import type { ComposeMode, DashboardEmail, ReplyInfo } from "../../shared/types";

/**
 * Escape HTML entities for safe display in quoted content.
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Parse a comma-separated address header into an array of bare email addresses.
 */
function parseAddressList(header: string): string[] {
  return header
    .split(",")
    .map((s) => s.trim())
    .map((s) => {
      const match = s.match(/<([^>]+)>/);
      return match ? match[1] : s;
    })
    .filter(Boolean);
}

/**
 * Compute ReplyInfo locally from a DashboardEmail without any IPC call.
 * This mirrors the logic from compose.ipc.ts extractReplyInfo but runs entirely
 * in the renderer process using data already in the store, so the reply pane
 * can open instantly. The inReplyTo/references fields use the email ID as a
 * placeholder — they get patched with proper Gmail Message-ID headers via
 * an async IPC call after the pane is already visible.
 */
export function computeLocalReplyInfo(
  email: DashboardEmail,
  mode: ComposeMode,
  userEmail?: string,
): ReplyInfo {
  const fromMatch = email.from.match(/<([^>]+)>/) || [null, email.from];
  const fromEmail = fromMatch[1] || email.from;

  const toAddresses = parseAddressList(email.to);
  const ccAddresses = email.cc ? parseAddressList(email.cc) : [];

  const cc: string[] = [];
  if (mode === "reply-all") {
    const exclude = new Set([fromEmail.toLowerCase()]);
    if (userEmail) exclude.add(userEmail.toLowerCase());

    const seen = new Set<string>();
    for (const addr of [...toAddresses, ...ccAddresses]) {
      const lower = addr.toLowerCase();
      if (!exclude.has(lower) && !seen.has(lower)) {
        seen.add(lower);
        cc.push(addr);
      }
    }
  }

  let subject = email.subject;
  if (mode === "forward") {
    if (!subject.toLowerCase().startsWith("fwd:")) {
      subject = `Fwd: ${subject}`;
    }
  } else {
    if (!subject.toLowerCase().startsWith("re:")) {
      subject = `Re: ${subject}`;
    }
  }

  const dateStr = new Date(email.date).toLocaleString("en-US", {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const escapedFrom = escapeHtml(email.from);
  const escapedSubject = escapeHtml(email.subject);
  const escapedTo = escapeHtml(email.to);

  const originalBody = email.body ?? "";

  let quotedBody: string;
  let attribution: string;

  if (mode === "forward") {
    let attachmentLine = "";
    if (email.attachments?.length) {
      const names = email.attachments.map((a) => escapeHtml(a.filename)).join(", ");
      attachmentLine = `<br>Attachments: ${names}`;
    }
    attribution = `---------- Forwarded message ---------<br>From: <strong>${escapedFrom}</strong><br>Date: ${dateStr}<br>Subject: ${escapedSubject}<br>To: ${escapedTo}${attachmentLine}`;
    quotedBody = `<br><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${attribution}</div><br><br>${originalBody}</div>`;
  } else {
    attribution = `On ${dateStr}, ${escapedFrom} wrote:`;
    quotedBody = `<br><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">${attribution}</div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${originalBody}</blockquote></div>`;
  }

  return {
    to: mode === "forward" ? [] : [fromEmail],
    cc,
    subject,
    threadId: email.threadId,
    inReplyTo: email.id,
    references: email.id,
    quotedBody,
    originalBody,
    attribution,
    ...(mode === "forward" &&
      email.attachments?.length && {
        forwardedAttachments: email.attachments,
      }),
  };
}
