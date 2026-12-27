import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import type { ProposedTime } from "../../shared/types";
import { useAppStore } from "../store";
import { addNotes, type PreparedEmail } from "./prepare-email";
import { noteOn } from "./proposed-times";

/*
 * What a person typed gets the app's own typeface and size, so every message
 * reads the same. Colors come from theme.css.
 */
const typedStyles = new CSSStyleSheet();
typedStyles.replaceSync(`
  :host { display: block; overflow-wrap: anywhere; }
  :host([data-keeps-lines="true"]) { white-space: pre-wrap; }
  :where(*:not(pre, pre *)) {
    font-family: inherit !important;
    font-size: inherit !important;
    line-height: inherit !important;
    max-width: 100%;
  }
  p { margin: 0 0 12px; }
  /* Outlook's paragraphs are single lines, with empty ones where it wants a gap */
  p[class^="Mso"] { margin: 0; }
  ul, ol { margin: 0 0 12px; padding-left: 17px; }
  ul { padding-left: 14px; }
  h1, h2, h3, h4, h5, h6 { margin: 20px 0 4px; }
  b, strong, th, h1, h2, h3, h4, h5, h6 { font-weight: 600; }
  a { color: inherit; text-underline-offset: 2px; }
  img { max-width: 100% !important; height: auto !important; }
  table { border-collapse: collapse; }
  td, th { vertical-align: top; }
  blockquote { margin: 12px 0; padding-left: 12px; border-left: 2px solid var(--line); color: var(--soft); }
  /* Lines someone lined up by hand need letters of equal width */
  pre { overflow-x: auto; font: 13px/20px ui-monospace, Menlo, monospace; }
  hr { border: 0; border-top: 1px solid var(--line); }
  .gmail_signature, .gmail_signature * { color: var(--soft) !important; }
  mark {
    margin: 0 -3px;
    padding: 1px 3px;
    background: var(--due) !important;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  mark, mark * { color: #000 !important; }
  /* Said by the app, in the middle of someone else's words, so it looks nothing like them */
  .exo-note {
    display: inline-block;
    margin: 0 4px 0 8px;
    padding: 1px 6px;
    border: 0;
    background: var(--line);
    color: var(--ink);
    font-size: 13px !important;
    line-height: 17px !important;
    user-select: none;
  }
  button.exo-note { background: var(--ink); color: var(--bg); }
  :host-context(.dark) :where(*:not(mark, mark *, .exo-note)) { color: inherit !important; }
  :host-context(.dark) :where(*:not(img, hr, mark, .exo-note)) { background-color: transparent !important; }
`);

/** Brings the marked sentence into view, for an email too long to show all of it. */
export function showMark(page: Element | null): void {
  page?.querySelectorAll(".inbox-email").forEach(({ shadowRoot }) => {
    // In the middle, so it is still there once the reply has grown a few lines
    shadowRoot?.querySelector("mark")?.scrollIntoView({ block: "center" });
  });
}

/** Starts an email to the address, instead of opening another mail app. */
function handleMailLink(event: Event): void {
  const link = event.composedPath().find((node) => node instanceof Element && node.matches("a"));
  if (!(link instanceof Element)) return;
  const href = link.getAttribute("href") ?? "";
  if (!href.startsWith("mailto:")) return;
  event.preventDefault();
  const { pathname, searchParams } = new URL(href);
  const text = searchParams.get("body") ?? "";
  useAppStore.getState().openCompose("new", undefined, {
    to: decodeURIComponent(pathname).split(",").filter(Boolean),
    subject: searchParams.get("subject") ?? "",
    bodyText: text,
    bodyHtml: text,
  });
}

function noteElement(time: ProposedTime, onPick: (time: string) => void): Element {
  // Nothing to press on a time the user can't make
  const note = document.createElement(time.event ? "span" : "button");
  note.className = "exo-note";
  note.textContent = noteOn(time);
  if (!time.event) {
    note.title = "Answer with this time";
    note.addEventListener("click", () => onPick(time.text));
  }
  return note;
}

function TypedEmail({
  content,
  keepsLines,
  times = [],
  onPickTime,
}: {
  content: DocumentFragment;
  keepsLines: boolean;
  times?: ProposedTime[];
  onPickTime: (time: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Its own root, so that nothing in an email can restyle the app
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [typedStyles];
    root.replaceChildren(document.importNode(content, true));
    addNotes(
      root,
      times.map((time) => ({ text: time.text, note: noteElement(time, onPickTime) })),
    );
  }, [content, times, onPickTime]);

  return (
    <div
      ref={hostRef}
      className="inbox-email"
      data-keeps-lines={keepsLines}
      onClick={(e: MouseEvent) => handleMailLink(e.nativeEvent)}
    />
  );
}

/** Keys pressed inside a frame stay there, so the app's shortcuts have to be passed on. */
function forwardKey(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && !["k", "f", ",", "j"].includes(event.key)) return;
  window.dispatchEvent(new KeyboardEvent("keydown", event));
}

function DesignedEmail({ page }: { page: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let stop = () => {};
    const start = () => {
      stop();
      const inner = frame.contentDocument;
      const view = inner?.defaultView;
      if (!inner?.body || !view) return;
      // Pictures and fonts can change the height long after the page has loaded
      const observer = new view.ResizeObserver(() => {
        frame.style.height = `${inner.body.scrollHeight}px`;
      });
      observer.observe(inner.body);
      inner.addEventListener("keydown", forwardKey);
      inner.addEventListener("click", handleMailLink);
      stop = () => observer.disconnect();
    };
    if (frame.contentDocument?.readyState === "complete") start();
    frame.addEventListener("load", start);
    return () => {
      frame.removeEventListener("load", start);
      stop();
    };
  }, [page]);

  return (
    <iframe
      ref={frameRef}
      className="inbox-email"
      srcDoc={page}
      referrerPolicy="no-referrer"
      title="Email"
    />
  );
}

export function EmailText({
  email,
  times,
  onPickTime,
}: {
  email: PreparedEmail;
  /** Times to meet that are in it, to say whether the user is free. */
  times?: ProposedTime[];
  onPickTime: (time: string) => void;
}) {
  return email.kind === "typed" ? (
    <TypedEmail
      content={email.content}
      keepsLines={email.keepsLines}
      times={times}
      onPickTime={onPickTime}
    />
  ) : (
    <DesignedEmail page={email.page} />
  );
}
