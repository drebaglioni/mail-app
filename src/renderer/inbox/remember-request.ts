import type { IpcResponse, Memory, MemoryScope } from "../../shared/types";
import { useAppStore } from "../store";
import { useNotice } from "./notice";

type Audience = { scope: MemoryScope; scopeValue: string | null; content: string };

function describe({ scope, scopeValue }: Audience, sender: string): string {
  if (scope === "global") return "everyone";
  if (scope === "category") return `emails about ${scopeValue ?? "this"}`;
  return scopeValue ?? sender;
}

/** Has every later draft follow a request too. The AI works out who it is for. */
export async function rememberRequest({
  request,
  sender,
  accountId,
  emailId,
}: {
  request: string;
  /** Who the reply was for, as a bare address. */
  sender: string;
  accountId: string;
  emailId: string;
}): Promise<void> {
  const senderEmail = sender.toLowerCase();
  const senderDomain = senderEmail.split("@")[1] ?? "";
  try {
    const guess: IpcResponse<Audience> = await window.api.memory.classify({
      content: request,
      senderEmail,
      senderDomain,
    });
    const audience: Audience = guess.success
      ? guess.data
      : { scope: "person", scopeValue: senderEmail, content: request };
    const saved: IpcResponse<Memory> = await window.api.memory.save({
      accountId,
      ...audience,
      source: "refinement",
      sourceEmailId: emailId,
    });
    if (!saved.success) throw new Error(saved.error);
    const { id } = saved.data;
    useNotice.getState().showNotice({
      text: `Saved for ${describe(audience, senderEmail)}`,
      undo: () => void window.api.memory.delete(id),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    useAppStore.getState().setError(`Couldn’t save that: ${detail}`);
  }
}
