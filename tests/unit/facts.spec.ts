/**
 * Codes and totals shown without opening the email. The promise under test:
 * the right one, or none.
 */
import { test, expect } from "@playwright/test";
import { findCode, findTotal } from "../../src/renderer/inbox/facts";

const NOW = Date.parse("2026-12-28T15:00:00Z");
const code = (subject: string, snippet = "", minutesAgo = 1) =>
  findCode({ subject, snippet, date: new Date(NOW - minutesAgo * 60_000).toISOString() }, NOW);

test.describe("findCode", () => {
  test("finds the code in the usual sign-in emails", () => {
    expect(code("482913 is your GitHub verification code")).toBe("482913");
    expect(code("G-482913 is your Google verification code")).toBe("482913");
    expect(code("Sign in to Acme", "Your one-time code is 482 913. It works for 10 minutes.")).toBe(
      "482 913",
    );
    expect(code("Slack confirmation code: 7XK-2QD")).toBe("7XK-2QD");
  });

  test("finds none once it has likely run out", () => {
    expect(code("482913 is your GitHub verification code", "", 90)).toBeNull();
  });

  test("finds none in other emails with numbers, or when it can't tell which", () => {
    expect(code("Save 20% with code 482913, sign in to use it")).toBeNull();
    expect(code("Error code 500123 on the login page of build 77120")).toBeNull();
    expect(code("Security update for 2026", "Please review the code of conduct.")).toBeNull();
  });
});

test.describe("findTotal", () => {
  const total = (body: string) => findTotal({ body });

  test("takes the total, not the parts it is made of", () => {
    expect(
      total(
        "<style>td { width: 100px }</style><table><tr><td>Subtotal</td><td>$180.00</td></tr><tr><td>Tax</td><td>$9.97</td></tr><tr><td><b>Order Total:</b></td><td>$189.97</td></tr></table>",
      ),
    ).toBe("$189.97");
    expect(total("<p>Total</p><p>12,50 €</p>")).toBe("12,50 €");
    expect(total("Amount paid&nbsp;US$1,204.00 on Dec 3")).toBe("US$1,204.00");
  });

  test("says nothing when there are several, or none", () => {
    expect(total("<p>Total $10.00</p><p>Total $25.00</p>")).toBeNull();
    expect(total("<p>Your order of 3 items has shipped</p>")).toBeNull();
  });
});
