import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { IpcResponse } from "../../shared/types";
import { getSenderIdentity } from "../services/email-capsule";
import { selectThreadedEmails, useAppStore } from "../store";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { threadMatchesSplit } from "../utils/split-conditions";
import { createTab, openTab } from "./actions";
import { SUGGESTED_TABS, describeRules, rulesFromWords, toTab, type TabRules } from "./tab-rules";

const RECENT_MAIL = 120;
const MOST_SHOWN = 12;

type Proposal = TabRules & { isLiteral?: boolean };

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
  if (!fallback) throw new Error("Add a name or a topic");
  return { ...fallback, isLiteral: true };
}

/** Describe the mail, see what would be in the tab, then make it. */
export function NewTab({ onClose }: { onClose: () => void }) {
  const [description, setDescription] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const splits = useAppStore((s) => s.splits);
  const threads = useAppStore(selectThreadedEmails).chronologicalThreads;
  const words = description.trim();

  const propose = useMutation({ mutationFn: proposeRules, onSuccess: setProposal });
  const create = useMutation({
    mutationFn: (rules: TabRules) =>
      createTab(
        toTab(
          { ...rules, name: rules.name.trim() },
          Math.max(-1, ...splits.map((split) => split.order)) + 1,
        ),
      ),
    onSuccess: (tab) => {
      if (!tab) return;
      onClose();
      openTab(tab.id);
    },
  });

  const matches = useMemo(() => {
    if (!proposal) return [];
    const tab = { ...toTab(proposal, 0), id: "" };
    return threads.filter((thread) => threadMatchesSplit(thread.latestEmail, tab));
  }, [proposal, threads]);

  const taken = new Set(splits.map((split) => split.name.trim().toLowerCase()));
  const suggestions = SUGGESTED_TABS.filter((tab) => !taken.has(tab.name.toLowerCase()));
  const isNameTaken = proposal !== null && taken.has(proposal.name.trim().toLowerCase());
  const canCreate = proposal !== null && proposal.name.trim() !== "" && !isNameTaken;

  const changeDescription = (text: string) => {
    setDescription(text);
    setProposal(null);
    propose.reset();
  };

  return (
    <form
      className="inbox-page"
      aria-label="New tab"
      onSubmit={(e) => {
        e.preventDefault();
        if (canCreate) create.mutate(proposal);
        else if (words && !proposal) propose.mutate(words);
      }}
    >
      <h1>New tab</h1>
      <div className="inbox-read">
        <div className="inbox-section">
          <label className="inbox-label" htmlFor="tab-mail">
            For
          </label>
          <div>
            <input
              id="tab-mail"
              autoFocus
              value={description}
              onChange={(e) => changeDescription(e.target.value)}
              disabled={propose.isPending}
              maxLength={500}
              placeholder="Mail about the house move"
            />
            {!words && !proposal && suggestions.length > 0 && (
              <p className="inbox-words">
                {suggestions.map((tab) => (
                  <button key={tab.name} type="button" onClick={() => setProposal(tab)}>
                    {tab.name}
                  </button>
                ))}
              </p>
            )}
            {propose.isPending && <p role="status">Working</p>}
            {propose.error && <p role="alert">{propose.error.message}</p>}
          </div>
        </div>
        {proposal && (
          <>
            <div className="inbox-section">
              <label className="inbox-label" htmlFor="tab-name">
                Name
              </label>
              <div>
                <input
                  id="tab-name"
                  value={proposal.name}
                  maxLength={40}
                  onChange={(e) => setProposal({ ...proposal, name: e.target.value })}
                />
                {isNameTaken && <p role="alert">You have a tab with this name</p>}
              </div>
            </div>
            <div className="inbox-section">
              <span className="inbox-label">Rules</span>
              <div>
                {describeRules(proposal.conditions).map((rule) => (
                  <p key={rule}>{rule}</p>
                ))}
                {proposal.isLiteral && (
                  <p role="status">AI is unavailable. Only these exact words match.</p>
                )}
              </div>
            </div>
            <div className="inbox-section">
              <span className="inbox-label">Emails</span>
              <div>
                {matches.length === 0 && <p role="status">None yet</p>}
                {matches.slice(0, MOST_SHOWN).map((thread) => (
                  <p key={thread.threadId} className="inbox-line">
                    <b>{getSenderIdentity({ from: thread.displaySender }).name}</b>{" "}
                    {decodeHtmlEntities(thread.subject)}
                  </p>
                ))}
                {matches.length > MOST_SHOWN && (
                  <p role="status">{matches.length - MOST_SHOWN} more</p>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <footer className="inbox-dock">
        <button
          type="submit"
          className="inbox-primary"
          disabled={proposal ? !canCreate || create.isPending : !words || propose.isPending}
        >
          {proposal ? "Create" : "Preview"}
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </footer>
    </form>
  );
}
