import type { MouseEvent } from "react";
import type { TiptapEditorHTMLElement } from "@tiptap/react";

const TEXT = ".ProseMirror";

/** The editor of the text being written on this page, if there is one. */
const editorOf = (page: Element | null) =>
  page?.querySelector<TiptapEditorHTMLElement>(TEXT)?.editor;

/** Whether the focus is on a page where a text is being written, if only on a button of it. */
export const isWritingHere = () =>
  editorOf(document.activeElement?.closest(".inbox-page") ?? null) !== undefined;

/**
 * Puts the cursor back where it was in the text. The browser itself would put
 * it at the start when it comes from a field.
 */
export function focusText(page: Element | null): void {
  editorOf(page)?.view.focus();
}

/** Gives the focus back to what had it before. */
export function returnFocus(element: Element): void {
  if (element.matches(TEXT)) focusText(element.closest(".inbox-page"));
  else if (element instanceof HTMLElement) element.focus({ preventScroll: true });
}

/** The empty page under a text belongs to it: pressed there, the cursor goes to its end. */
export function continueText(e: MouseEvent<HTMLElement>): void {
  const editor = editorOf(e.currentTarget);
  if (!editor || !(e.target instanceof HTMLElement)) return;
  const isEmptyPage =
    e.target.matches(".inbox-page, .inbox-read, .inbox-answer, .inbox-section, .inbox-writing") &&
    e.clientY > editor.view.dom.getBoundingClientRect().bottom &&
    // Not its scrollbar
    e.nativeEvent.offsetX < e.target.clientWidth;
  if (!isEmptyPage) return;
  e.preventDefault();
  // The editor's own command for this moves the focus a moment later
  editor.commands.setTextSelection(editor.state.doc.content.size);
  editor.view.focus();
}
