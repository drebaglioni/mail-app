import { useState, type ReactNode } from "react";
import type { DashboardEmail } from "../../shared/types";
import { shortDate } from "./short-date";

const FULL_DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

function Details({ email }: { email: DashboardEmail }) {
  const sentAt = new Date(email.date);
  const rows: Array<[string, string | undefined]> = [
    ["From", email.from],
    ["To", email.to],
    ["Cc", email.cc],
    ["Bcc", email.bcc],
    ["Sent", Number.isNaN(sentAt.getTime()) ? email.date : FULL_DATE.format(sentAt)],
  ];
  return (
    <dl className="inbox-details">
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** One message of the open conversation. Folded, it is a single line. */
export function Message({
  email,
  name,
  address,
  preview,
  isOpen,
  onToggle,
  onReply,
  onReplyAll,
  onForward,
  children,
}: {
  email: DashboardEmail;
  name: string;
  address: string;
  preview: string;
  isOpen: boolean;
  /** Missing when it is the only message, which has nothing to fold away for. */
  onToggle?: () => void;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: () => void;
  children: ReactNode;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const toggleDetails = () => setShowDetails(!showDetails);

  return (
    <article className="inbox-message" data-open={isOpen}>
      <div className="inbox-from">
        <button
          onClick={onToggle ?? toggleDetails}
          aria-expanded={onToggle ? isOpen : showDetails}
          data-testid="thread-message-header"
        >
          <b>{name}</b>
          <span>{isOpen ? address !== name && address : preview}</span>
          <time>{shortDate(new Date(email.date).getTime())}</time>
        </button>
        {isOpen && (
          <div>
            <button onClick={toggleDetails} aria-expanded={showDetails}>
              Details
            </button>
            <button onClick={onReply}>Reply</button>
            <button onClick={onReplyAll}>Reply all</button>
            <button onClick={onForward}>Forward</button>
          </div>
        )}
      </div>
      {isOpen && showDetails && <Details email={email} />}
      {isOpen && children}
    </article>
  );
}
