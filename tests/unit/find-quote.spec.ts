/**
 * Finding the sentence the AI quoted. The promise under test: the highlight is
 * on those exact words, or nowhere.
 */
import { test, expect } from "@playwright/test";
import { findQuote } from "../../src/renderer/inbox/find-quote";

const found = (text: string, quote: string) => {
  const range = findQuote(text, quote);
  return range && text.slice(range.start, range.end);
};

test.describe("findQuote", () => {
  test("finds the sentence, whatever its spaces, quotes and dashes look like", () => {
    const email = "Hi,\n\nCould you\nsend\u00a0me Sam’s “final” draft – today?\n\nThanks";
    expect(found(email, `Could you send me Sam's "final" draft - today?`)).toBe(
      "Could you\nsend\u00a0me Sam’s “final” draft – today?",
    );
    expect(found("Peux-tu m’envoyer le café ? Merci", "Peux-tu m'envoyer le café?")).toBe(
      "Peux-tu m’envoyer le café",
    );
  });

  test("takes in what is attached to the first and last word", () => {
    expect(found("One thing: (are you free on\nFriday?!) Best", "are you free on Friday")).toBe(
      "(are you free on\nFriday?!)",
    );
  });

  test("finds nothing when the words are not the email's own", () => {
    const email = "Can you send me the planning by Friday?";
    expect(found(email, "Can you send the planning by Friday?")).toBeNull();
    expect(found(email, "Can you send me the plan")).toBeNull();
    expect(found(email, "?")).toBeNull();
  });

  test("a short question isn't mistaken for the same word earlier on", () => {
    const range = findQuote("Some thoughts on the plan.\n\nThoughts?", "Thoughts?");
    expect(range?.start).toBe(28);
  });
});
