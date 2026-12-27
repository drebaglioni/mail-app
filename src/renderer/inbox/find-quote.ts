export type TextRange = { start: number; end: number };

const WORD = String.raw`\p{L}\p{M}\p{N}`;

/**
 * Where `quote` stands in `text`, or null if the text doesn't have those words
 * in that order. Only words count: the AI reads an email without its
 * formatting, and may write its spaces, quotation marks or dashes differently.
 */
export function findQuote(text: string, quote: string): TextRange | null {
  const words = quote.match(new RegExp(`[${WORD}]+`, "gu"));
  if (!words) return null;

  // Takes in what is attached to the first and last word, such as "(" or "?"
  const pattern = new RegExp(
    `(?<![${WORD}])[^\\s${WORD}]{0,3}${words.join(`[^${WORD}]+`)}(?![${WORD}])[^\\s${WORD}]{0,3}`,
    "giu",
  );
  const matches = [...text.matchAll(pattern)];
  // A short one, such as "Thoughts?", can have its word earlier in the email too
  const match = matches.find(([found]) => found.includes(quote)) ?? matches.at(0);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}
