import latin from "@fontsource-variable/libre-franklin/files/libre-franklin-latin-wght-normal.woff2?url";
import latinItalic from "@fontsource-variable/libre-franklin/files/libre-franklin-latin-wght-italic.woff2?url";
import latinExt from "@fontsource-variable/libre-franklin/files/libre-franklin-latin-ext-wght-normal.woff2?url";
import { findQuote } from "./find-quote";
import type { KeyLabel } from "./key-email";

/** The sentence to highlight, because it says what the sender wants. */
export type Ask = { quote: string; tone?: KeyLabel["tone"] };

const BLOCK =
  /^(?:address|article|aside|blockquote|center|div|dl|dt|dd|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|td|th|tr|ul)$/i;
const SKIPPED = /^(?:style|blockquote)$/i;
// Layout tables come in stacks; a person's email has at most a signature or two
const DESIGNED_TABLES = 3;

/** Newsletters and receipts laid out by a designer, as opposed to typed by a person. */
export function isDesigned(html: string, hasRichBackground: boolean): boolean {
  return hasRichBackground || (html.match(/<table[\s>]/gi)?.length ?? 0) >= DESIGNED_TABLES;
}

/** Wraps `quote` in <mark> wherever it runs. `html` has to be sanitized already. */
export function markQuote(html: string, quote: string): string {
  // A template's contents are inert: nothing in it loads or runs
  const template = document.createElement("template");
  template.innerHTML = html;

  let text = "";
  const pieces: Array<{ node: Text; start: number }> = [];
  const read = (parent: Node) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        pieces.push({ node, start: text.length });
        text += node.data;
      } else if (node instanceof Element) {
        // Words on either side of a line break are two words
        const breaksLine = BLOCK.test(node.tagName) || node.tagName === "BR";
        if (breaksLine) text += "\n";
        if (!SKIPPED.test(node.tagName)) read(node);
        if (breaksLine) text += "\n";
      }
    }
  };
  read(template.content);

  const found = findQuote(text, quote);
  if (!found) return html;
  for (const { node, start } of pieces) {
    const from = Math.max(found.start - start, 0);
    const to = Math.min(found.end - start, node.length);
    if (from >= to || !node.data.slice(from, to).trim()) continue;
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    range.surroundContents(document.createElement("mark"));
  }
  return template.innerHTML;
}

const COLORS = {
  light: {
    bg: "#fff",
    ink: "#000",
    soft: "#6b6b6b",
    line: "#e3e3e3",
    fill: "#f0f0f0",
    mark: "#ececec",
  },
  dark: {
    bg: "#161616",
    ink: "#f5f5f5",
    soft: "#9b9b9b",
    line: "#333",
    fill: "#292929",
    mark: "#3a3a3a",
  },
};
const TONES = {
  light: { due: "#ffe83d", sign: "#ffb8d9" },
  dark: { due: "#ffe83d", sign: "#ffa9d0" },
};

/**
 * The page an HTML email is shown in, in the new look. What a person typed gets
 * the app's own typeface and size, so every message reads the same. A designed
 * email keeps its design.
 */
export function buildEmailPage({
  html,
  theme,
  isDesigned,
  isCard,
  keepNewlines,
  tone,
}: {
  html: string;
  theme: "light" | "dark";
  isDesigned: boolean;
  /** A light email on a dark window needs a margin of its own. */
  isCard: boolean;
  keepNewlines: boolean;
  tone?: KeyLabel["tone"];
}): string {
  const color = COLORS[theme];
  const headings = "h1, h2, h3, h4, h5, h6";
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <base target="_blank">
  <style>
    @font-face { font-family: "Libre Franklin Variable"; font-weight: 100 900; font-display: block; src: url("${latinExt}") format("woff2");
      unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20C0; }
    @font-face { font-family: "Libre Franklin Variable"; font-weight: 100 900; font-display: block; src: url("${latin}") format("woff2");
      unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    @font-face { font-family: "Libre Franklin Variable"; font-weight: 100 900; font-style: italic; font-display: block; src: url("${latinItalic}") format("woff2"); }
    :root { color-scheme: ${theme}; }
    /* On html, not body, so that everything below can be told to inherit it */
    html { background: ${color.bg}; font: 400 16px/25px "Libre Franklin Variable", system-ui, sans-serif${isDesigned ? "" : " !important"}; }
    body {
      margin: 0;
      padding: ${isCard ? "16px" : "0 4px"};
      color: ${color.ink};
      font-variant-numeric: tabular-nums;
      word-break: break-word;${keepNewlines ? "\n      white-space: pre-line;" : ""}
      -webkit-font-smoothing: antialiased;
    }
    ${
      isCard
        ? `/* The frame is a little wider than the column, but a card should line up with it */
    html { box-sizing: border-box; min-height: 100vh; border: solid ${COLORS.dark.bg}; border-width: 0 4px; }`
        : ""
    }
    body > :first-child { margin-top: 0 !important; }
    body > :last-child { margin-bottom: 0 !important; }
    p { margin: 0 0 12px; }
    /* Outlook's paragraphs are single lines, with empty ones where it wants a gap */
    p[class^="Mso"] { margin: 0; }
    b, strong, th, ${headings} { font-weight: 600; }
    a { color: inherit; text-underline-offset: 2px; }
    img { max-width: 100% !important; height: auto !important; }
    /* Hides the stand-in's own words; the line above the email says it already */
    img[title*="Remote image blocked"] { background: ${color.fill}; object-position: -9999px; }
    table { max-width: 100% !important; border-collapse: collapse; overflow-wrap: anywhere; }
    td, th { max-width: 100%; vertical-align: top; }
    blockquote { margin: 12px 0; padding-left: 12px; border-left: 2px solid ${color.line}; color: ${color.soft}; }
    /* Lines someone lined up by hand need letters of equal width */
    pre { max-width: 100%; overflow-x: auto; font: 14px/20px ui-monospace, Menlo, monospace; }
    hr { border: 0; border-top: 1px solid ${color.line}; }
    mark { margin: 0 -4px; padding: 0 4px; border-radius: 3px 7px 4px 8px; background: ${tone ? TONES[theme][tone] : color.mark}; color: inherit;
      -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    ${
      isDesigned
        ? ""
        : `:where(body, body *:not(pre, pre *)) { font-family: inherit !important; font-size: inherit !important; line-height: inherit !important; }
    ${headings} { margin: 20px 0 4px; }`
    }
    ${
      theme === "dark"
        ? `:where(body, body *) { color: ${color.ink} !important; }
    :where(body, body *:not(img, hr, mark)) { background-color: transparent !important; }
    blockquote, blockquote * { color: ${color.soft} !important; }`
        : ""
    }
    ${tone ? "mark, mark * { color: #000 !important; }" : ""}
  </style>
</head>
<body>${html}</body>
</html>`;
}
