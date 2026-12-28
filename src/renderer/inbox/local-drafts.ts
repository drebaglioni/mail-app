import type { IpcResponse, LocalDraft } from "../../shared/types";
import { useAppStore } from "../store";

type DraftContent = Pick<
  LocalDraft,
  "to" | "cc" | "bcc" | "subject" | "bodyHtml" | "bodyText" | "attachments"
>;

/** Saves over the draft it came from, or as a new one, which it returns. */
export async function keepLocalDraft(
  id: string | undefined,
  accountId: string,
  draft: DraftContent,
): Promise<LocalDraft | undefined> {
  const { addLocalDraft, updateLocalDraft, setError } = useAppStore.getState();
  if (id) {
    updateLocalDraft(id, { ...draft, updatedAt: Date.now() });
    await window.api.compose.updateLocalDraft(id, draft);
    return undefined;
  }
  const saved: IpcResponse<LocalDraft> = await window.api.compose.saveLocalDraft({
    accountId,
    ...draft,
  });
  if (!saved.success) {
    setError(`Couldn’t save the draft: ${saved.error}`);
    return undefined;
  }
  addLocalDraft(saved.data);
  return saved.data;
}

export function deleteLocalDraft(id: string | undefined): void {
  if (!id) return;
  useAppStore.getState().removeLocalDraft(id);
  void window.api.compose.deleteLocalDraft(id);
}
