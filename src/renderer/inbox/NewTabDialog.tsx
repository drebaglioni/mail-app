import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import type { InboxSplit, IpcResponse } from "../../shared/types";
import { selectThreadedEmails, useAppStore } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { threadMatchesSplit } from "../utils/split-conditions";
import { createTab } from "./actions";
import { Seal } from "./sender";
import { SUGGESTED_TABS, describeRules, rulesFromWords, toTab, type TabRules } from "./tab-rules";

const RECENT_MAIL = 120;
const PREVIEW_ROWS = 5;

type Proposal = TabRules & { note?: string };

async function proposeRules(description: string): Promise<Proposal> {
  const recentMail = selectThreadedEmails(useAppStore.getState())
    .chronologicalThreads.slice(0, RECENT_MAIL)
    .map(({ latestReceivedEmail: { from, subject } }) => ({ from, subject }));
  const response: IpcResponse<TabRules> = await window.api.splits.suggestRules({
    description,
    recentMail,
  });
  if (response.success) return response.data;

  const fallback = rulesFromWords(description);
  if (!fallback) throw new Error("Try describing the mail with a name or a topic.");
  return {
    ...fallback,
    note: "Exo’s AI couldn’t be reached, so this only looks for your exact words.",
  };
}

export function NewTabDialog({
  existing,
  onCreated,
  onClose,
}: {
  existing: InboxSplit[];
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const [description, setDescription] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const threads = useAppStore(selectThreadedEmails).chronologicalThreads;

  // On the window, because focus falls back to the page when a focused button
  // goes away. Capturing keeps the app's own shortcuts from acting behind this.
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.target instanceof Element && e.target.closest(".inbox-box")) return;
      e.stopPropagation();
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [onClose]);

  const propose = useMutation({ mutationFn: proposeRules, onSuccess: setProposal });
  const create = useMutation({
    mutationFn: (rules: TabRules) =>
      createTab(
        toTab(
          { ...rules, name: rules.name.trim() },
          Math.max(-1, ...existing.map((split) => split.order)) + 1,
        ),
      ),
    onSuccess: (tab) => tab && onCreated(tab.id),
  });

  const matches = useMemo(() => {
    if (!proposal) return [];
    const tab = { ...toTab(proposal, 0), id: "" };
    return threads.filter((thread) => threadMatchesSplit(thread.latestEmail, tab));
  }, [proposal, threads]);

  const taken = new Set(existing.map((split) => split.name.trim().toLowerCase()));
  const suggestions = SUGGESTED_TABS.filter((tab) => !taken.has(tab.name.toLowerCase()));
  const isNameTaken = proposal !== null && taken.has(proposal.name.trim().toLowerCase());

  return createPortal(
    <div
      className="inbox-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="inbox-box" role="dialog" aria-modal="true" aria-label="Make a new tab">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (description.trim()) propose.mutate(description.trim());
          }}
        >
          <input
            autoFocus
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setProposal(null);
              propose.reset();
            }}
            disabled={propose.isPending}
            maxLength={500}
            placeholder="What should go in this tab?"
            aria-label="What should go in this tab?"
          />
        </form>

        {!proposal && (
          <div className="inbox-box-body">
            {propose.isPending ? (
              <p role="status">Looking through your mail…</p>
            ) : (
              <p>
                Describe it in your own words, like “anything about the house move”. You’ll see what
                lands there before you make it.
              </p>
            )}
            {propose.error && <p role="alert">{propose.error.message}</p>}
            {!propose.isPending && (
              <div className="inbox-box-actions">
                {!description.trim() &&
                  suggestions.map((tab) => (
                    <button key={tab.name} className="inbox-pick" onClick={() => setProposal(tab)}>
                      {tab.name}
                    </button>
                  ))}
                {description.trim() && (
                  <button
                    className="inbox-solid"
                    onClick={() => propose.mutate(description.trim())}
                  >
                    See what fits
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {proposal && (
          <div className="inbox-box-body">
            {proposal.note && <p role="status">{proposal.note}</p>}
            <label className="inbox-box-name">
              Name
              <input
                value={proposal.name}
                maxLength={40}
                onChange={(e) => setProposal({ ...proposal, name: e.target.value })}
              />
            </label>
            <ul className="inbox-box-rules">
              {describeRules(proposal.conditions).map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
            <h3>
              {matches.length === 0
                ? "Nothing in your inbox fits yet"
                : `${matches.length} ${matches.length === 1 ? "email" : "emails"} would land here now`}
            </h3>
            {matches.slice(0, PREVIEW_ROWS).map((thread) => (
              <div key={thread.threadId} className="inbox-row inbox-row-small">
                <Seal from={thread.displaySender} />
                <b>{getSenderIdentity({ from: thread.displaySender }).name}</b>
                <span className="inbox-row-why">{decodeHtmlEntities(thread.subject)}</span>
              </div>
            ))}
            {isNameTaken && <p role="alert">You already have a tab called {proposal.name}.</p>}
            <div className="inbox-box-actions">
              <button
                className="inbox-solid"
                disabled={!proposal.name.trim() || isNameTaken || create.isPending}
                onClick={() => create.mutate(proposal)}
              >
                Make this tab
              </button>
              <button className="inbox-quiet" onClick={() => setProposal(null)}>
                Change it
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
