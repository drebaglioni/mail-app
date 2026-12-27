import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { draftBodyToHtml } from "../../shared/draft-utils";
import type { AttachmentMeta, DashboardEmail, IpcResponse, ReplyInfo } from "../../shared/types";
import {
  selectAdvanceThreads,
  selectOpenThread,
  useAppStore,
  type ComposeState,
  type RestoredDraft,
} from "../store";
import { AttachmentPreviewModal } from "../components/AttachmentList";
import { formatSnoozeTime } from "../components/SnoozeMenu";
import { THREAD_NAV_EVENT } from "../hooks/useKeyboardShortcuts";
import { getSenderIdentity } from "../services/email-capsule";
import { detectTrackingNumbers, detectUnsubscribeUrl } from "../services/email-facts";
import { trackEvent } from "../services/posthog";
import { computeLocalReplyInfo } from "../services/reply-info";
import { buildNameMap, splitAddressList } from "../utils/address-parsing";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { openNextThread } from "./actions";
import { Dock } from "./Dock";
import { showMark } from "./EmailText";
import { findCode } from "./facts";
import { askIn, threadNeedsYou } from "./inbox-model";
import { deleteLocalDraft, keepLocalDraft } from "./local-drafts";
import { Message, prepareMessage } from "./Message";
import {
  findDraft,
  isMine,
  replyTarget,
  selectOpenEmails,
  writeReply,
  type ReplyMode,
} from "./open-thread";
import { proposedTimesQuery, useProposedTimes } from "./proposed-times";
import { answerWithTime, Reply, type SentReply, type WrittenReply } from "./Reply";
import { continueText } from "./text-cursor";
import { ThreadActions } from "./ThreadActions";

const PREPARED_AHEAD = 3;

/** Fetches what the app doesn't hold yet of the open conversation. */
function useLoadedEmails(): { emails: DashboardEmail[]; isMissing: boolean } {
  const threadId = useAppStore((s) => s.selectedThreadId);
  const emailId = useAppStore((s) => s.selectedEmailId);
  const emails = useAppStore(selectOpenEmails);

  const { isFetched } = useQuery({
    queryKey: ["open-thread", threadId, emailId],
    queryFn: async () => {
      const state = useAppStore.getState();
      let accountId = selectOpenEmails(state)[0]?.accountId;
      if (!accountId && emailId) {
        // Opened from somewhere else, such as a suggestion in the ⌘K box
        const found: IpcResponse<DashboardEmail | null> = await window.api.gmail.getEmail(emailId);
        if (!found.success || !found.data) return false;
        state.addEmails([found.data]);
        accountId = found.data.accountId;
      }
      if (!accountId) return false;
      const thread: IpcResponse<DashboardEmail[]> = await window.api.emails.getThread(
        threadId,
        accountId,
      );
      if (thread.success) useAppStore.getState().addEmails(thread.data);
      return thread.success;
    },
    enabled: threadId !== null,
    gcTime: 0,
  });
  return { emails, isMissing: isFetched && emails.length === 0 };
}

/** Gets the next emails ready while nothing else is going on, so that they open at once. */
function usePreparedAhead(): void {
  const threadId = useAppStore((s) => s.selectedThreadId);
  const client = useQueryClient();
  useEffect(() => {
    const waiting = requestIdleCallback(() => {
      const threads = selectAdvanceThreads(useAppStore.getState());
      const current = threads.findIndex((thread) => thread.threadId === threadId);
      for (const thread of threads.slice(current + 1, current + 1 + PREPARED_AHEAD)) {
        prepareMessage(thread.latestEmail, askIn(thread));
        if (threadNeedsYou(thread)) {
          void client.prefetchQuery(proposedTimesQuery(thread.latestReceivedEmail.id));
        }
      }
    });
    return () => cancelIdleCallback(waiting);
  }, [threadId, client]);
}

/** Where reading starts: the first of the new emails, or the last one. */
function firstNew(emails: DashboardEmail[]): string {
  let start = emails.length - 1;
  while (start > 0 && emails[start - 1].labelIds?.includes("UNREAD")) start -= 1;
  return emails[start].id;
}

function titleOf([oldest]: DashboardEmail[]): string {
  // When the oldest is itself a reply, its "Re:" says nothing. A forward's does.
  const isReply = oldest.inReplyTo || /^re:\s/i.test(oldest.subject);
  return decodeHtmlEntities(isReply ? oldest.subject.replace(/^(?:re:\s*)+/i, "") : oldest.subject);
}

function useReplyInfo(
  email: DashboardEmail,
  mode: ReplyMode,
  accountId: string,
  accountEmail: string,
): ReplyInfo | null {
  const { data: full } = useQuery({
    queryKey: ["reply-info", email.id, mode, accountId],
    queryFn: async () => {
      const response: IpcResponse<ReplyInfo | null> = await window.api.compose.getReplyInfo(
        email.id,
        mode,
        accountId,
      );
      return response.success ? response.data : null;
    },
    staleTime: Infinity,
  });
  const local = useMemo(
    () => (email.body ? computeLocalReplyInfo(email, mode, accountEmail) : null),
    [email, mode, accountEmail],
  );
  // The app can work out everything itself, except for what threads the reply
  return useMemo(
    () =>
      local && full
        ? { ...local, inReplyTo: full.inReplyTo, references: full.references }
        : (local ?? full ?? null),
    [local, full],
  );
}

function Answer({
  emails,
  target,
  mode,
  request,
  accountId,
  accountEmail,
  nameMap,
  timeRef,
  onWrite,
  children,
}: {
  emails: DashboardEmail[];
  target: DashboardEmail;
  mode: ReplyMode;
  /** The user's last request to write. Missing if they only have a draft to read. */
  request: ComposeState;
  accountId: string;
  accountEmail: string;
  nameMap: Map<string, string>;
  timeRef: Ref<(time: string) => void>;
  onWrite: () => void;
  children: ReactNode;
}) {
  const info = useReplyInfo(target, mode, accountId, accountEmail);
  const found = findDraft(emails, mode);
  const owner = found?.owner;
  const saved = owner?.draft;
  const restored = request?.restoredDraft;
  const draft = useMemo((): RestoredDraft | null => {
    if (restored) return restored;
    if (!saved) return null;
    // Who a reply to one person goes to says nothing about a reply to everyone
    const people = found?.mode === mode ? { to: saved.to, cc: saved.cc, bcc: saved.bcc } : {};
    const { body, attachments } = saved;
    return { bodyHtml: draftBodyToHtml(body), bodyText: body, attachments, ...people };
  }, [restored, saved, found?.mode, mode]);

  // A new draft from the AI replaces the one on screen, but never what the user
  // is writing. Losing the cursor there would turn typing into shortcuts.
  const heldKey = useRef<string>();
  const kind = mode === "forward" ? "forward" : "reply";
  const key = heldKey.current?.startsWith(kind) ? heldKey.current : `${kind}|${saved?.body}`;

  if (!info) return null;

  const { updateEmail, closeCompose } = useAppStore.getState();
  const localDraftId = restored?.localDraftId;
  const clearDraft = () => {
    if (owner) updateEmail(owner.id, { draft: undefined });
    deleteLocalDraft(localDraftId);
  };

  const handleSent = (sent: SentReply) => {
    const state = useAppStore.getState();
    trackEvent("email_sent", { type: mode, has_attachments: sent.attachments !== undefined });
    const threads = selectAdvanceThreads(state);
    clearDraft();
    state.addEmails([
      {
        ...sent,
        // A forward goes out in a thread of its own, but belongs here too
        threadId: target.threadId,
        accountId,
        from: accountEmail,
        to: sent.to.join(", "),
        cc: sent.cc?.join(", "),
        bcc: sent.bcc?.join(", "),
        date: new Date().toISOString(),
        isUnread: false,
        labelIds: ["SENT"],
      },
    ]);
    state.addRecentlyRepliedThread(target.threadId);
    closeCompose();
    if (state.activeSearchQuery === null) openNextThread(threads, target.threadId);
    void window.api.sync.now(accountId);
  };

  const handleKeep = (written: WrittenReply) => {
    if (localDraftId) {
      void keepLocalDraft(localDraftId, accountId, { ...written, subject: info.subject });
      return;
    }
    const { bodyText, to, cc, bcc, attachments } = written;
    const keeper = owner ?? emails.find((email) => !email.draft) ?? target;
    const some = (people: string[]) => (people.length > 0 ? people : undefined);
    updateEmail(keeper.id, {
      draft: {
        ...keeper.draft,
        body: bodyText,
        status: "edited",
        createdAt: keeper.draft?.createdAt ?? Date.now(),
        composeMode: mode,
        to: some(to),
        cc: some(cc),
        bcc: some(bcc),
        attachments,
      },
    });
    void window.api.drafts.save(keeper.id, bodyText, mode, to, cc, bcc, attachments);
  };

  const handleDiscard = () => {
    clearDraft();
    if (owner) void window.api.drafts.save(owner.id, "");
    closeCompose();
  };

  return (
    <Reply
      key={key}
      info={info}
      mode={mode}
      emailId={target.id}
      accountId={accountId}
      accountEmail={accountEmail}
      draft={draft}
      request={request}
      nameMap={nameMap}
      timeRef={timeRef}
      onWrite={() => {
        heldKey.current = key;
        onWrite();
      }}
      onSent={handleSent}
      onKeep={handleKeep}
      onClose={closeCompose}
      onDiscard={handleDiscard}
    >
      {children}
    </Reply>
  );
}

function CopyCode({ code }: { code: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const handleCopy = async () => {
    await navigator.clipboard.writeText(code.replace(/\s/g, ""));
    setIsCopied(true);
  };
  return (
    <button className="inbox-primary" onClick={() => void handleCopy()}>
      {isCopied ? "Copied" : `Copy ${code}`}
    </button>
  );
}

function Conversation({ emails }: { emails: DashboardEmail[] }) {
  const latest = emails[emails.length - 1];
  const accountId = latest.accountId ?? "";
  const accountEmail =
    useAppStore((s) => s.accounts.find((account) => account.id === accountId)?.email) ?? "";
  const nameMap = useMemo(() => buildNameMap(emails), [emails]);
  const thread = useAppStore(selectOpenThread);
  const snoozed = useAppStore((s) => s.snoozedThreads.get(latest.threadId));
  const compose = useAppStore((s) => s.composeState);
  const focusedId = useAppStore((s) => s.focusedThreadEmailId);
  const { setFocusedThreadEmailId } = useAppStore.getState();

  const readRef = useRef<HTMLDivElement>(null);
  const [startId] = useState(() => firstNew(emails));
  const [isUnfolded, setIsUnfolded] = useState(false);
  const [openedIds, setOpenedIds] = useState<ReadonlySet<string>>(new Set());
  const [preview, setPreview] = useState<{ file: AttachmentMeta; data: string } | null>(null);
  const handlePreview = useCallback(
    (file: AttachmentMeta, data: string) => setPreview({ file, data }),
    [],
  );
  const handleOpen = useCallback((id: string) => setOpenedIds((ids) => new Set([...ids, id])), []);

  // Everything from where reading starts is open, including what arrives later
  const start = Math.max(
    0,
    emails.findIndex((email) => email.id === startId),
  );
  // One earlier email says more as a line of its own than as "1 earlier"
  const foldedCount = isUnfolded || start < 2 ? 0 : start;
  const earlier = emails.slice(0, foldedCount);
  const earlierNames = [
    ...new Set(earlier.map((email) => (isMine(email) ? "you" : getSenderIdentity(email).name))),
  ];

  useEffect(() => {
    const handleStep = (event: Event) => {
      const step = event instanceof CustomEvent && event.detail === "prev" ? -1 : 1;
      const current = emails.findIndex((email) => email.id === (focusedId ?? startId));
      const next = emails[current + step];
      if (!next) return;
      setIsUnfolded(true);
      handleOpen(next.id);
      setFocusedThreadEmailId(next.id);
      requestAnimationFrame(() =>
        readRef.current
          ?.querySelector(`[data-email-id="${CSS.escape(next.id)}"]`)
          ?.scrollIntoView({ block: "start" }),
      );
    };
    window.addEventListener(THREAD_NAV_EVENT, handleStep);
    return () => window.removeEventListener(THREAD_NAV_EVENT, handleStep);
  }, [emails, focusedId, startId, handleOpen, setFocusedThreadEmailId]);

  const target = replyTarget(emails) ?? latest;
  const isWriting =
    compose?.isOpen === true &&
    compose.mode !== "new" &&
    emails.some((email) => email.id === compose.replyToEmailId);
  const mode = isWriting && compose.mode !== "new" ? compose.mode : findDraft(emails)?.mode;

  const isFromOther = !isMine(target);
  const peopleCount = splitAddressList([target.to, target.cc].filter(Boolean).join(", ")).length;
  const unsubscribeUrl = useMemo(
    () => detectUnsubscribeUrl(emails.map((email) => email.body ?? "")),
    [emails],
  );
  const needsYou = thread !== undefined && threadNeedsYou(thread);
  const ask = askIn(thread);
  const code = isFromOther ? findCode(target) : null;
  const [parcel] = useMemo(
    () => detectTrackingNumbers(emails.map((email) => email.body ?? "")),
    [emails],
  );
  // Nobody answers a newsletter, so there the button would only be in the way
  const showsReply = needsYou || !(unsubscribeUrl || code || parcel);
  const times = useProposedTimes(target.id, isFromOther && showsReply);
  const actions = (
    <>
      {parcel && (
        <button
          className={needsYou ? undefined : "inbox-primary"}
          onClick={() => window.open(parcel.url, "_blank")}
          title={`${parcel.carrier} ${parcel.trackingNumber}`}
        >
          Track package
        </button>
      )}
      <ThreadActions
        emails={emails}
        sender={isFromOther ? getSenderIdentity(target) : undefined}
        answering={mode ?? (showsReply ? "reply-all" : undefined)}
        canReplyToOne={peopleCount > 1}
        unsubscribeUrl={unsubscribeUrl}
      />
    </>
  );
  const timeRef = useRef<(time: string) => void>(null);
  const handlePickTime = useCallback(
    (time: string) => {
      if (timeRef.current) return timeRef.current(time);
      const text = answerWithTime(time);
      const reply = { bodyHtml: draftBodyToHtml(text), bodyText: text };
      useAppStore.getState().openCompose("reply-all", target.id, reply);
    },
    [target.id],
  );

  return (
    <section className="inbox-page" aria-label="Open email" onMouseDown={continueText}>
      <h1>{titleOf(emails)}</h1>
      <div ref={readRef} className="inbox-read" data-testid="reading-scroll">
        {snoozed && (
          <p className="inbox-section">
            <b>Snoozed</b>
            <span>until {formatSnoozeTime(snoozed.snoozeUntil)}</span>
          </p>
        )}
        {foldedCount > 0 && (
          <button className="inbox-section inbox-folded" onClick={() => setIsUnfolded(true)}>
            <b>{foldedCount} earlier</b>
            <span>{earlierNames.join(", ")}</span>
          </button>
        )}
        {emails.slice(foldedCount).map((email, index) => (
          <Message
            key={email.id}
            email={email}
            isOpen={index + foldedCount >= start || openedIds.has(email.id)}
            ask={email.id === target.id ? ask : undefined}
            times={email.id === target.id ? times : undefined}
            names={nameMap}
            onOpen={handleOpen}
            onPickTime={handlePickTime}
            onPreview={handlePreview}
          />
        ))}
      </div>
      {mode && accountEmail ? (
        <Answer
          emails={emails}
          target={
            (isWriting && emails.find((email) => email.id === compose.replyToEmailId)) || target
          }
          mode={mode}
          request={isWriting ? compose : null}
          accountId={accountId}
          accountEmail={accountEmail}
          nameMap={nameMap}
          timeRef={timeRef}
          // What is being answered, next to where the answer is written
          onWrite={() => showMark(readRef.current)}
        >
          {actions}
        </Answer>
      ) : (
        <Dock>
          {code && <CopyCode code={code} />}
          {showsReply && (
            <button
              className={needsYou ? "inbox-primary" : undefined}
              onClick={() => writeReply("reply-all")}
              title="Reply (R)"
            >
              Reply
            </button>
          )}
          {actions}
        </Dock>
      )}
      {preview && (
        <AttachmentPreviewModal
          attachment={preview.file}
          data={preview.data}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}

/** The open conversation, and the reply to it. */
export function Reader() {
  const threadId = useAppStore((s) => s.selectedThreadId);
  const { emails, isMissing } = useLoadedEmails();
  usePreparedAhead();

  // Deleted somewhere else while it was open here
  useEffect(() => {
    if (isMissing) useAppStore.setState({ selectedThreadId: null, selectedEmailId: null });
  }, [isMissing]);

  if (emails.length === 0) return <section className="inbox-page" aria-busy="true" />;
  // Keyed, so that nothing of one conversation is left over in the next
  return <Conversation key={threadId} emails={emails} />;
}
