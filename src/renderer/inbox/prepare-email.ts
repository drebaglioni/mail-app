import DOMPurify from "dompurify";
import latin from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url";
import latinItalic from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-italic.woff2?url";
import latinExt from "@fontsource-variable/instrument-sans/files/instrument-sans-latin-ext-wght-normal.woff2?url";
import { allowWebPictures, EMAIL_IMAGE_SCHEME } from "../../shared/email-image";
import {
  hasRichBackground,
  isHtmlContent,
  isPlainTextInHtml,
  SANITIZE_CONFIG,
  stripLargeDataUris,
} from "../services/email-body-cache";
import { splitQuotedContent } from "../services/quote-elision";
import { findQuote } from "./find-quote";

export type PreparedEmail = {
  /** Whether it ends in earlier messages, which stay out unless asked for. */
  hasQuoted: boolean;
  /** Pictures left out, because loading them tells the sender it was opened. */
  hiddenPictures: number;
} & (
  | {
      /** Written by a person, so it goes into the page in the app's own type. */
      kind: "typed";
      content: DocumentFragment;
      keepsLines: boolean;
    }
  | {
      /** Laid out by a designer, so it keeps its looks and gets a page of its own. */
      kind: "designed";
      page: string;
    }
);

export type PrepareOptions = {
  theme: "light" | "dark";
  showsPictures: boolean;
  showsQuoted: boolean;
  /** The sentence to highlight, because it says what the sender wants. */
  ask?: string;
};

const CONFIG = {
  ...SANITIZE_CONFIG,
  ALLOWED_URI_REGEXP: /^(?:https?|mailto|cid):/i,
  // Newsletters keep their styles in <head>, which would be dropped otherwise
  FORCE_BODY: true,
  RETURN_DOM_FRAGMENT: true,
} as const;

// Layout tables come in stacks; a person's email has at most a signature or two
const DESIGNED_TABLES = 3;
const INLINE_TAGS = /<(?:a|b|em|font|i|mark|span|strong|u)\b[^>]*>/gi;

function isDesigned(html: string): boolean {
  if ((html.match(/<table[\s>]/gi)?.length ?? 0) >= DESIGNED_TABLES) return true;
  // Highlighting a few words doesn't make a layout
  return hasRichBackground(html.replace(INLINE_TAGS, ""));
}

const TRACKER_SIZE = 4;

function sideOf(picture: HTMLImageElement, side: "width" | "height"): number {
  return parseFloat(picture.getAttribute(side) ?? picture.style[side]);
}

function emptyPicture(width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width || 320}" height="${height || 72}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Returns how many pictures were left out. */
function handlePictures(
  content: DocumentFragment,
  { isLayout, showsPictures }: { isLayout: boolean; showsPictures: boolean },
): number {
  let hidden = 0;
  for (const picture of content.querySelectorAll("img")) {
    const src = picture.getAttribute("src") ?? "";
    if (src.startsWith("data:")) continue;
    const width = sideOf(picture, "width");
    const height = sideOf(picture, "height");
    const isTracker = width <= TRACKER_SIZE && height <= TRACKER_SIZE;
    if (isTracker || !/^https?:/i.test(src)) {
      picture.remove();
    } else if (showsPictures) {
      picture.src = `${EMAIL_IMAGE_SCHEME}:${src}`;
    } else {
      hidden++;
      // In a layout the space has to stay; among typed words a gap says nothing
      if (isLayout) picture.src = emptyPicture(width, height);
      else picture.remove();
    }
  }
  return hidden;
}

const BLOCK =
  /^(?:address|article|aside|blockquote|br|center|div|dl|dt|dd|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|td|th|tr|ul)$/i;
const SKIPPED = /^(?:style|blockquote)$/i;

type Piece = { node: Text; start: number };

/** The words of an email, and which part of it each of them is in. */
function readWords(content: Node): { text: string; pieces: Piece[] } {
  let text = "";
  const pieces: Piece[] = [];
  const read = (parent: Node) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        pieces.push({ node, start: text.length });
        text += node.data;
      } else {
        // Words on either side of a line break are two words
        const breaksLine = BLOCK.test(node.nodeName);
        if (breaksLine) text += "\n";
        if (!SKIPPED.test(node.nodeName)) read(node);
        if (breaksLine) text += "\n";
      }
    }
  };
  read(content);
  return { text, pieces };
}

/** Wraps `quote` in <mark> wherever it runs. */
function markQuote(content: DocumentFragment, quote: string): void {
  const { text, pieces } = readWords(content);
  const found = findQuote(text, quote);
  if (!found) return;
  for (const { node, start } of pieces) {
    const from = Math.max(found.start - start, 0);
    const to = Math.min(found.end - start, node.length);
    if (from >= to || !node.data.slice(from, to).trim()) continue;
    const range = node.ownerDocument.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    range.surroundContents(node.ownerDocument.createElement("mark"));
  }
}

/** Puts each note right after the words it is about, which come in this order. */
export function addNotes(content: Node, notes: Array<{ text: string; note: Element }>): void {
  let done = 0;
  for (const { text: quote, note } of notes) {
    const { text, pieces } = readWords(content);
    const found = findQuote(text.slice(done), quote);
    if (!found) continue;
    // Before the comma or the question mark that follows
    const words = text.slice(done, done + found.end).replace(/[^\p{L}\p{N}]+$/u, "");
    const end = done + words.length;
    const piece = pieces.filter(({ start }) => start < end).at(-1);
    if (!piece) continue;
    piece.node.splitText(end - piece.start).before(note);
    done = end + (note.textContent?.length ?? 0);
  }
}

function isBlank(node: Node): boolean {
  if (node.textContent?.trim() && node.nodeType !== Node.COMMENT_NODE) return false;
  if (!(node instanceof Element)) return true;
  return !node.matches("img, hr") && !node.querySelector("img, hr");
}

/** Drops the empty lines and margins above or below what someone typed. */
function trimEnd(parent: Node, end: "firstChild" | "lastChild"): void {
  let child = parent[end];
  while (child && isBlank(child)) {
    parent.removeChild(child);
    child = parent[end];
  }
  if (!(child instanceof HTMLElement)) return;
  const { style } = child;
  if (end === "firstChild") style.marginTop = "0";
  else style.marginBottom = "0";
  if (!/^(?:pre|table)$/i.test(child.nodeName)) trimEnd(child, end);
}

const LINK = /https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)\]}]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Plain text, with its web and email addresses made into links. */
function textToContent(text: string): DocumentFragment {
  const { content } = document.createElement("template");
  let end = 0;
  for (const { 0: address, index } of text.matchAll(LINK)) {
    const link = content.ownerDocument.createElement("a");
    link.setAttribute("href", /^https?:/.test(address) ? address : `mailto:${address}`);
    link.append(address);
    content.append(text.slice(end, index), link);
    end = index + address.length;
  }
  content.append(text.slice(end));
  return content;
}

function decodeEntities(text: string): string {
  const field = document.createElement("textarea");
  field.innerHTML = text;
  return field.value;
}

function prepare(
  body: string,
  { theme, showsPictures, showsQuoted, ask }: PrepareOptions,
): PreparedEmail {
  const light = stripLargeDataUris(body);
  const { newContent, hasQuotedContent } = splitQuotedContent(light);
  const shown = showsQuoted ? light : newContent;
  // Some senders escape their HTML, which then arrives looking like plain text
  const decoded = isHtmlContent(shown) ? shown : decodeEntities(shown);
  const isHtml = isHtmlContent(decoded);

  // An email that can't be read as HTML is shown as it came, not as an empty page
  const content = (isHtml && DOMPurify.sanitize(decoded, CONFIG)) || textToContent(decoded);
  const isLayout = isHtml && isDesigned(decoded);
  const hiddenPictures = handlePictures(content, { isLayout, showsPictures });
  if (ask) markQuote(content, ask);
  // Handled outside the window: see setWindowOpenHandler in window.ts
  for (const link of content.querySelectorAll("a")) link.target = "_blank";
  const common = { hasQuoted: hasQuotedContent, hiddenPictures };

  if (isLayout) {
    const holder = content.ownerDocument.createElement("div");
    holder.append(content);
    const page = designedPage({
      // Backgrounds load through the styles, which the rules block until then
      html: showsPictures ? allowWebPictures(holder.innerHTML) : holder.innerHTML,
      theme: theme === "dark" && !hasRichBackground(decoded) ? "dark" : "light",
      isCard: theme === "dark" && hasRichBackground(decoded),
      keepsLines: isPlainTextInHtml(decoded),
    });
    return { ...common, kind: "designed", page };
  }

  for (const style of content.querySelectorAll("style")) style.remove();
  trimEnd(content, "firstChild");
  trimEnd(content, "lastChild");
  return {
    ...common,
    kind: "typed",
    content,
    keepsLines: !isHtml || isPlainTextInHtml(decoded),
  };
}

const MOST_KEPT = 120;
const prepared = new Map<string, PreparedEmail>();

/**
 * An email made safe and ready to draw. The work is done once per email, ahead
 * of time where possible: it takes several times longer than drawing it.
 */
export function prepareEmail(
  { id, body }: { id: string; body: string },
  options: PrepareOptions,
): PreparedEmail {
  const { theme, showsPictures, showsQuoted, ask = "" } = options;
  const key = [id, theme, showsPictures, showsQuoted, ask].join("\n");
  const kept = prepared.get(key);
  // Set again, so that the one used longest ago is always first
  if (kept) prepared.delete(key);
  const email = kept ?? prepare(body, options);
  prepared.set(key, email);
  if (prepared.size > MOST_KEPT) {
    const [oldest] = prepared.keys();
    prepared.delete(oldest);
  }
  return email;
}

function designedPage({
  html,
  theme,
  isCard,
  keepsLines,
}: {
  html: string;
  theme: "light" | "dark";
  /** A light email on a dark window needs a margin of its own. */
  isCard: boolean;
  keepsLines: boolean;
}): string {
  const color =
    theme === "light"
      ? { bg: "#fff", ink: "#000", soft: "#737373", line: "#e5e5e5" }
      : { bg: "#1b1b1b", ink: "#f2f2f2", soft: "#949494", line: "#383838" };
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="referrer" content="no-referrer">
  <base target="_blank">
  <style>
    @font-face { font-family: "Instrument Sans Variable"; font-weight: 400 700; font-display: block; src: url("${latinExt}") format("woff2");
      unicode-range: U+100-130, U+132-151, U+154-2BA, U+2C7, U+2DD, U+1E80-1EFF; }
    @font-face { font-family: "Instrument Sans Variable"; font-weight: 400 700; font-display: block; src: url("${latin}") format("woff2");
      unicode-range: U+0-FF, U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212; }
    @font-face { font-family: "Instrument Sans Variable"; font-weight: 400 700; font-style: italic; font-display: block; src: url("${latinItalic}") format("woff2"); }
    :root { color-scheme: ${theme}; }
    html { background: ${color.bg}; font: 400 15px/23px "Instrument Sans Variable", system-ui, sans-serif; }
    body {
      margin: 0;
      padding: ${isCard ? "16px" : "0"};
      color: ${color.ink};
      word-break: break-word;${keepsLines ? "\n      white-space: pre-line;" : ""}
      -webkit-font-smoothing: antialiased;
    }
    body > :first-child { margin-top: 0 !important; }
    body > :last-child { margin-bottom: 0 !important; }
    p { margin: 0 0 12px; }
    b, strong, th, h1, h2, h3, h4, h5, h6 { font-weight: 600; }
    a { color: inherit; text-underline-offset: 2px; }
    img { max-width: 100% !important; height: auto !important; }
    img[src^="data:image/svg+xml,%3Csvg"] { background: ${color.line}; }
    table { max-width: 100% !important; border-collapse: collapse; overflow-wrap: anywhere; }
    td, th { max-width: 100%; vertical-align: top; }
    blockquote { margin: 12px 0; padding-left: 12px; border-left: 2px solid ${color.line}; color: ${color.soft}; }
    pre { max-width: 100%; overflow-x: auto; }
    hr { border: 0; border-top: 1px solid ${color.line}; }
    mark { margin: 0 -3px; padding: 1px 3px; background: #ffe600; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    ${
      theme === "dark"
        ? `:where(body, body *) { color: ${color.ink} !important; }
    :where(body, body *:not(img, hr, mark)) { background-color: transparent !important; }
    blockquote, blockquote * { color: ${color.soft} !important; }`
        : ""
    }
    mark, mark * { color: #000 !important; }
  </style>
</head>
<body>${html}</body>
</html>`;
}
