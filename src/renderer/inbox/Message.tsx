import { useQuery } from "@tanstack/react-query";
import { memo, useState } from "react";
import type { AttachmentMeta, DashboardEmail, IpcResponse, ProposedTime } from "../../shared/types";
import { useAppStore } from "../store";
import { getSenderIdentity } from "../services/email-capsule";
import { getTrustedRemoteImageSender, trustRemoteImageSender } from "../services/trusted-images";
import { splitAddressList } from "../utils/address-parsing";
import { decodeHtmlEntities } from "../utils/decode-html-entities";
import { EmailText } from "./EmailText";
import { ReceivedFiles } from "./Files";
import { useNotice } from "./notice";
import { isMine, namePeople } from "./open-thread";
import { prepareEmail, type PreparedEmail } from "./prepare-email";
import { shortDate } from "./short-date";

const FULL_DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

/** A forward is about the message inside it, which otherwise counts as quoted. */
const isForwarded = (email: DashboardEmail) => /^\s*(?:fwd?|fw|wg|tr|rv)\s*:/i.test(email.subject);

/** Makes an email ready to draw, the way it is first shown. */
export function prepareMessage(
  email: DashboardEmail,
  ask: string | undefined,
  shown: { pictures?: boolean; quoted?: boolean } = {},
): PreparedEmail | null {
  if (!email.body) return null;
  return prepareEmail(
    { id: email.id, body: email.body },
    {
      theme: useAppStore.getState().resolvedTheme,
      showsPictures: shown.pictures ?? getTrustedRemoteImageSender(getSenderIdentity(email).email),
      showsQuoted: shown.quoted ?? isForwarded(email),
      ask,
    },
  );
}

function recipientsOf({ to, cc }: DashboardEmail): string[] {
  return splitAddressList([to, cc].filter(Boolean).join(", "));
}

/** Nothing if it only went to the user. */
function sentTo(email: DashboardEmail, names: Map<string, string>): string | null {
  const people = namePeople(recipientsOf(email), names);
  return people === "" || people === "you" ? null : `to ${people}`;
}

function Details({
  email,
  onAnswer,
}: {
  email: DashboardEmail;
  onAnswer: (mode: "reply" | "reply-all" | "forward") => void;
}) {
  const sentAt = new Date(email.date);
  const rows: Array<[string, string | undefined]> = [
    ["From", email.from],
    ["To", email.to],
    ["Cc", email.cc],
    ["Bcc", email.bcc],
    ["Sent", Number.isNaN(sentAt.getTime()) ? email.date : FULL_DATE.format(sentAt)],
  ];
  return (
    <div className="inbox-details">
      <dl>
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{decodeHtmlEntities(value)}</dd>
              </div>
            ),
        )}
      </dl>
      <button onClick={() => onAnswer("reply")}>Reply</button>
      <button onClick={() => onAnswer("reply-all")}>Reply all</button>
      <button onClick={() => onAnswer("forward")}>Forward</button>
    </div>
  );
}

/** Who the sender is, if Exo has looked them up. */
function Role({ address }: { address: string }) {
  const { data: role } = useQuery({
    queryKey: ["sender-role", address],
    queryFn: async () => {
      const found: IpcResponse<{ title?: string; company?: string } | null> =
        await window.api.sender.getProfile(address);
      return found.success
        ? [found.data?.title, found.data?.company].filter(Boolean).join(", ")
        : "";
    },
    staleTime: 300_000,
  });
  return role ? <span title={role}>{role}</span> : null;
}

/** One email of the conversation. Folded, it is a single line. */
export const Message = memo(function Message({
  email,
  isOpen,
  ask,
  times,
  names,
  onOpen,
  onPickTime,
  onPreview,
}: {
  email: DashboardEmail;
  isOpen: boolean;
  ask: string | undefined;
  times: ProposedTime[] | undefined;
  /** What people are called, by address, for headers that only have the address. */
  names: Map<string, string>;
  onOpen: (id: string) => void;
  onPickTime: (time: string) => void;
  onPreview: (file: AttachmentMeta, data: string) => void;
}) {
  // Redraws it when the theme changes, since a designed email depends on it
  useAppStore((s) => s.resolvedTheme);
  const [isDetailed, setIsDetailed] = useState(false);
  const [pictures, setPictures] = useState<boolean>();
  const [quoted, setQuoted] = useState<boolean>();

  const sender = getSenderIdentity(email);
  const isOwn = isMine(email);
  const name = isOwn ? "You" : sender.name;
  if (!isOpen) {
    return (
      <button
        className="inbox-section inbox-folded"
        onClick={() => onOpen(email.id)}
        data-email-id={email.id}
        data-testid="thread-message-header"
      >
        <b>{name}</b>
        <span>{decodeHtmlEntities(email.snippet ?? "")}</span>
      </button>
    );
  }

  const prepared = prepareMessage(email, ask, { pictures, quoted });
  const recipients = sentTo(email, names);

  const showPictures = () => {
    setPictures(true);
    useNotice.getState().showNotice({
      text: "Pictures shown",
      undo: () => setPictures(false),
      extra: {
        label: `Always for ${sender.name}`,
        run: () => trustRemoteImageSender(sender.email),
      },
    });
  };

  return (
    <article
      className="inbox-section"
      data-email-id={email.id}
      data-designed={prepared?.kind === "designed"}
    >
      <header className="inbox-label">
        <button
          onClick={() => setIsDetailed(!isDetailed)}
          aria-expanded={isDetailed}
          title={sender.email}
          data-testid="thread-message-header"
        >
          <b>{name}</b>
          {!isOwn && <Role address={sender.email} />}
          <time>{shortDate(Date.parse(email.date))}</time>
          {recipients && <span>{recipients}</span>}
        </button>
        {prepared !== null && prepared.hiddenPictures > 0 && (
          <button onClick={showPictures}>Show pictures</button>
        )}
      </header>
      <div className="inbox-text" data-ph-no-capture>
        {isDetailed && (
          <Details
            email={email}
            onAnswer={(mode) => useAppStore.getState().openCompose(mode, email.id)}
          />
        )}
        {prepared ? (
          <EmailText email={prepared} times={times} onPickTime={onPickTime} />
        ) : (
          <p role="status" className="inbox-late">
            Loading
          </p>
        )}
        {email.attachments && email.attachments.length > 0 && email.accountId && (
          <ReceivedFiles
            files={email.attachments}
            emailId={email.id}
            accountId={email.accountId}
            onPreview={onPreview}
          />
        )}
        {prepared?.hasQuoted && !quoted && !isForwarded(email) && (
          <button className="inbox-quoted" onClick={() => setQuoted(true)}>
            Show quoted text
          </button>
        )}
      </div>
    </article>
  );
});
