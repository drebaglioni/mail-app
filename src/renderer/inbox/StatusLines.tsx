import { useQuery } from "@tanstack/react-query";
import type { IpcResponse, OutboxItem, ScheduledMessage } from "../../shared/types";
import { UpdateBanner } from "../components/UpdateBanner";
import { useAppStore } from "../store";
import { MenuItem, WordMenu } from "./Menu";

const WHEN = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

async function unwrap<T>(request: Promise<IpcResponse<T>>): Promise<T> {
  const response = await request;
  if (!response.success) throw new Error(response.error);
  return response.data;
}

function report(request: Promise<IpcResponse<unknown>>): void {
  unwrap(request).catch((error: unknown) =>
    useAppStore.getState().setError(error instanceof Error ? error.message : String(error)),
  );
}

function Scheduled() {
  const accountId = useAppStore((s) => s.currentAccountId);
  const { scheduled } = useAppStore((s) => s.scheduledMessageStats);
  const { data: messages = [] } = useQuery({
    // The count is part of the key so the list reloads when it changes
    queryKey: ["scheduled-messages", accountId, scheduled],
    queryFn: () =>
      unwrap<ScheduledMessage[]>(window.api.scheduledSend.list(accountId ?? undefined)),
    enabled: scheduled > 0,
  });
  if (scheduled === 0) return null;

  return (
    <div className="inbox-status">
      <WordMenu word={`${scheduled} scheduled`} label="Scheduled">
        {messages.map(({ id, subject, to, scheduledAt }) => (
          <MenuItem
            key={id}
            hint={WHEN.format(scheduledAt)}
            onClick={() => report(window.api.scheduledSend.cancel(id))}
          >
            Cancel “{subject || to.join(", ")}”
          </MenuItem>
        ))}
      </WordMenu>
    </div>
  );
}

function NotSent() {
  const { failed } = useAppStore((s) => s.outboxStats);
  const { data: items = [] } = useQuery({
    queryKey: ["outbox", failed],
    queryFn: async () => {
      const all = await unwrap<OutboxItem[]>(window.api.outbox.getItems());
      return all.filter((item) => item.status === "failed");
    },
    enabled: failed > 0,
  });
  if (failed === 0) return null;

  return (
    <div className="inbox-status" role="alert">
      <span>{failed} not sent</span>
      {items.length > 0 && (
        <WordMenu word="Show" label="Not sent">
          {items.map(({ id, subject, to, errorMessage }) => (
            <MenuItem
              key={id}
              hint={errorMessage}
              onClick={() => report(window.api.outbox.retry(id))}
            >
              Retry “{subject || to.join(", ")}”
            </MenuItem>
          ))}
        </WordMenu>
      )}
    </div>
  );
}

/** What is on its way or stuck, in as few words as it takes. Usually nothing. */
export function StatusLines({
  hasCheckFailed,
  onCheckMail,
}: {
  hasCheckFailed: boolean;
  onCheckMail: () => void;
}) {
  const isOnline = useAppStore((s) => s.isOnline);
  const hasSignedOut = useAppStore((s) => s.expiredAccountIds.size > 0);
  const { pending } = useAppStore((s) => s.outboxStats);
  const accountId = useAppStore((s) => s.currentAccountId);
  const loading = useAppStore((s) =>
    accountId
      ? s.syncProgress[accountId]
      : Object.values(s.syncProgress).find((progress) => progress !== null),
  );

  return (
    <>
      {loading && loading.total > 0 && (
        <p className="inbox-status" role="status">
          Loading {loading.fetched.toLocaleString()} of {loading.total.toLocaleString()}
        </p>
      )}
      {!isOnline && (
        <p className="inbox-status" role="status">
          Offline{pending > 0 && `, ${pending} waiting`}
        </p>
      )}
      {isOnline && pending > 0 && (
        <p className="inbox-status" role="status">
          {hasSignedOut ? `${pending} waiting` : `Sending ${pending}`}
        </p>
      )}
      <NotSent />
      {isOnline && hasCheckFailed && (
        <div className="inbox-status" role="alert">
          <span>Couldn’t get new mail</span>
          <button onClick={onCheckMail}>Retry</button>
        </div>
      )}
      <Scheduled />
      <UpdateBanner />
    </>
  );
}
