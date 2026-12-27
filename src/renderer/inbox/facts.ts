import type { DashboardEmail } from "../../shared/types";
import type { EmailThread } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";

const CODE_LASTS = 3_600_000;
const CODE_WORD = /\b(?:codes?|passcode|otp)\b/i;
const SIGN_IN =
  /\b(?:verif\w*|confirm\w*|authenticat\w*|sign(?:ing)?[ -]?in|log(?:ging)?[ -]?in|login|security|one-time|passcode|otp|2fa)\b/i;
const OFFER = /\b(?:off|save|discount|promo\w*|coupon|gift|sale|order|booking|reservation)\b/i;
const CODE =
  /(?<![\w$€£#&=./+-])(?:G-)?(\d{3}[ -]\d{3}|\d{4,8}|[A-Z\d]{3}-[A-Z\d]{3})(?![\w%/-]|[.,]\d)/g;
const YEAR = /^(?:19|20)\d\d$/;

/** The code of a sign-in email, while it can still be of use. */
export function findCode(
  { subject, snippet, date }: Pick<DashboardEmail, "subject" | "snippet" | "date">,
  now = Date.now(),
): string | null {
  if (now - Date.parse(date) > CODE_LASTS) return null;
  const text = `${subject}\n${snippet ?? ""}`;
  if (!CODE_WORD.test(text) || !SIGN_IN.test(text) || OFFER.test(text)) return null;
  const codes = new Set(
    [...text.matchAll(CODE)].map(([, code]) => code).filter((code) => !YEAR.test(code)),
  );
  // Two different ones, and there is no telling which it is
  return codes.size === 1 ? [...codes][0] : null;
}

const AMOUNT = String.raw`((?:US|CA|AU)?[$€£¥]\s?\d[\d.,]*\d|\d[\d.,]*\d\s?[€£]|(?:USD|EUR|GBP)\s?\d[\d.,]*\d)`;
// The surest name first. "Total" alone can also be of one line in a list.
const TOTALS = [
  "grand total|order total|total paid|total charged|amount paid|amount charged|you paid|total amount",
  String.raw`(?<!sub|sub-|sub )total`,
].map((name) => new RegExp(String.raw`\b(?:${name})\b[^\d$€£¥]{0,40}?${AMOUNT}`, "gi"));

// By email, because the list asks again on every change
const totals = new WeakMap<object, string | null>();

/** What a receipt adds up to, if it says so without contradicting itself. */
export function findTotal(email: Pick<DashboardEmail, "body">): string | null {
  if (!email.body) return null;
  const known = totals.get(email);
  if (known !== undefined) return known;

  const text = decodeHtmlEntities(
    email.body
      .replace(/<(style|script|title)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;|\s+/g, " "),
  );
  let total: string | null = null;
  for (const pattern of TOTALS) {
    const amounts = new Set([...text.matchAll(pattern)].map(([, amount]) => amount));
    if (amounts.size === 0) continue;
    if (amounts.size === 1) total = [...amounts][0];
    break;
  }
  totals.set(email, total);
  return total;
}

export function isReceipt({ analysis }: EmailThread): boolean {
  return analysis?.automatedCategory === "receipts" || analysis?.automatedCategory === "orders";
}
