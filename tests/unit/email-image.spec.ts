import { test, expect } from "@playwright/test";
import { allowWebPictures } from "../../src/shared/email-image";

test.describe("allowWebPictures", () => {
  test("sends pictures and backgrounds from the web through the app", () => {
    expect(
      allowWebPictures(
        '<img alt="Logo" src="https://example.com/a.png"><td style="background: url(&quot;http://example.com/b.png&quot;)">',
      ),
    ).toBe(
      '<img alt="Logo" src="email-image:https://example.com/a.png"><td style="background: url(&quot;email-image:http://example.com/b.png&quot;)">',
    );
  });

  test("leaves links and pictures that came with the email alone", () => {
    const html = '<a href="https://example.com">x</a><img src="data:image/png;base64,abc">';
    expect(allowWebPictures(html)).toBe(html);
  });
});
