import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { IpcResponse, Memory, MemoryScope } from "../../shared/types";
import { useAppStore } from "../store";
import { useNotice } from "./notice";

type Audience = { scope: MemoryScope; scopeValue: string | null };

/**
 * Offered after a rewrite in the user's own words: should replies always come
 * out that way? The AI suggests the wording and who it's for.
 */
export function RememberBox({
  request,
  senderEmail,
  accountId,
  emailId,
  onClose,
}: {
  request: string;
  senderEmail: string;
  accountId: string;
  emailId: string;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState<string>();
  const [picked, setPicked] = useState<Audience>();
  const senderDomain = senderEmail.split("@")[1] ?? "";
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.scrollIntoView({ block: "nearest" }), []);

  const { data: suggestion, isLoading } = useQuery({
    queryKey: ["memory-suggestion", request, senderEmail],
    queryFn: async () => {
      const response: IpcResponse<Audience & { content: string }> =
        await window.api.memory.classify({ content: request, senderEmail, senderDomain });
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    staleTime: Infinity,
    // Without a suggestion the box still works
    retry: false,
  });

  const choices: Array<Audience & { label: string }> = [
    ...(senderDomain
      ? [
          { scope: "person" as const, scopeValue: senderEmail, label: senderEmail },
          {
            scope: "domain" as const,
            scopeValue: senderDomain,
            label: `anyone at ${senderDomain}`,
          },
        ]
      : []),
    ...(suggestion?.scope === "category"
      ? [{ ...suggestion, label: `emails about ${suggestion.scopeValue ?? "this"}` }]
      : []),
    { scope: "global", scopeValue: null, label: "everyone" },
  ];
  const audience: Audience = picked ?? suggestion ?? choices[0];
  const content = typed ?? suggestion?.content ?? request;

  const save = useMutation({
    mutationFn: async () => {
      const response: IpcResponse<Memory> = await window.api.memory.save({
        accountId,
        scope: audience.scope,
        scopeValue: audience.scopeValue,
        content: content.trim(),
        source: "refinement",
        sourceEmailId: emailId,
      });
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSuccess: ({ id }) => {
      onClose();
      useNotice.getState().showNotice({
        text: "Exo will write that way from now on",
        undo: () => void window.api.memory.delete(id),
        extra: {
          label: "See it",
          run: () => useAppStore.getState().setShowSettings(true, "memories"),
        },
      });
    },
  });

  return (
    <div ref={boxRef} className="inbox-remember">
      <h3>Should Exo always do this?</h3>
      <input
        value={content}
        onChange={(e) => setTyped(e.target.value)}
        aria-label="What Exo should remember"
      />
      {isLoading ? (
        <p role="status">Working out who this is for…</p>
      ) : (
        <div className="inbox-which" role="group" aria-label="Who this is for">
          <span>For</span>
          {choices.map(({ label, ...choice }) => (
            <button
              key={choice.scope}
              aria-pressed={choice.scope === audience.scope}
              onClick={() => setPicked(choice)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {save.error && <p role="alert">Couldn’t save that. {save.error.message}</p>}
      <div className="inbox-box-actions">
        <button
          className="inbox-primary"
          disabled={!content.trim() || isLoading || save.isPending}
          onClick={() => save.mutate()}
        >
          Always do this
        </button>
        <button onClick={onClose}>Just this once</button>
      </div>
    </div>
  );
}
