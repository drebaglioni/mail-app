import { useQuery } from "@tanstack/react-query";
import type { IpcResponse, ScheduledMessage } from "../../shared/types";
import { UpdateBanner } from "../components/UpdateBanner";
import { useAppStore } from "../store";
import { openTab } from "./actions";
import { MenuItem, WordMenu } from "./Menu";
import { TabBar } from "./TabBar";

const WHEN = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function ScheduledMenu() {
  const accountId = useAppStore((s) => s.currentAccountId);
  const { scheduled } = useAppStore((s) => s.scheduledMessageStats);
  const { data: messages = [] } = useQuery({
    // The count is part of the key so the list reloads when it changes
    queryKey: ["scheduled-messages", accountId, scheduled],
    queryFn: async () => {
      const response: IpcResponse<ScheduledMessage[]> = await window.api.scheduledSend.list(
        accountId ?? undefined,
      );
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    enabled: scheduled > 0,
  });
  if (scheduled === 0) return null;

  const cancel = async (id: string) => {
    const response: IpcResponse<unknown> = await window.api.scheduledSend.cancel(id);
    if (!response.success) useAppStore.getState().setError(response.error);
  };

  return (
    <WordMenu word={`${scheduled} scheduled`} label="Scheduled emails">
      <p>Choose one to stop it. It goes back to your drafts.</p>
      {messages.map(({ id, subject, to, scheduledAt }) => (
        <MenuItem key={id} hint={WHEN.format(scheduledAt)} onClick={() => void cancel(id)}>
          {subject || to.join(", ")}
        </MenuItem>
      ))}
    </WordMenu>
  );
}

function AccountMenu({ onSwitch }: { onSwitch: (accountId: string | null) => void }) {
  const accounts = useAppStore((s) => s.accounts);
  const currentId = useAppStore((s) => s.currentAccountId);
  const expiredIds = useAppStore((s) => s.expiredAccountIds);
  if (accounts.length < 2) return null;

  const current = accounts.find((account) => account.id === currentId);
  return (
    <WordMenu word={current?.email ?? "All inboxes"} label="Switch account">
      <MenuItem isCurrent={!current} onClick={() => onSwitch(null)}>
        All inboxes
      </MenuItem>
      {accounts.map(({ id, email }) => (
        <MenuItem
          key={id}
          isCurrent={id === currentId}
          hint={expiredIds.has(id) && "Signed out"}
          onClick={() => onSwitch(id)}
        >
          {email}
        </MenuItem>
      ))}
    </WordMenu>
  );
}

/**
 * The window's title bar in the new look: tabs on the left, everything else on
 * the right. Anything still on its way, or stuck, gets a few words here.
 */
export function TopBar({
  isChecking,
  hasCheckFailed,
  onCheckMail,
  onSwitchAccount,
  onShowShortcuts,
}: {
  isChecking: boolean;
  hasCheckFailed: boolean;
  onCheckMail: () => void;
  onSwitchAccount: (accountId: string | null) => void;
  onShowShortcuts: () => void;
}) {
  const isOnline = useAppStore((s) => s.isOnline);
  const { pending, failed } = useAppStore((s) => s.outboxStats);
  const snoozedCount = useAppStore((s) => s.snoozedThreadIds.size);
  const { openSearch, openCompose, setShowSettings } = useAppStore.getState();

  return (
    <header className="inbox-bar titlebar-drag">
      <h1 className="sr-only">Exo</h1>
      <TabBar />
      <div className="inbox-tools titlebar-no-drag">
        {isOnline && pending > 0 && <span role="status">{pending} sending</span>}
        {!isOnline && (
          <span role="status">You’re offline{pending > 0 && `, ${pending} waiting to send`}</span>
        )}
        {failed > 0 && <span role="alert">{failed} didn’t send</span>}
        {hasCheckFailed && (
          <button data-danger="true" onClick={onCheckMail}>
            Couldn’t check for mail. Try again
          </button>
        )}
        <UpdateBanner />
        <ScheduledMenu />
        <AccountMenu onSwitch={onSwitchAccount} />
        <button onClick={openSearch} title="Search (/)">
          Search
        </button>
        <button onClick={() => openCompose("new")} title="Write an email (C)">
          Write
        </button>
        <WordMenu word="Menu" label="Menu">
          <MenuItem onClick={() => openTab("__sent__")}>Sent</MenuItem>
          <MenuItem hint={snoozedCount || undefined} onClick={() => openTab("__snoozed__")}>
            Snoozed
          </MenuItem>
          <hr />
          <MenuItem isDisabled={isChecking} onClick={onCheckMail}>
            {isChecking ? "Checking for new mail…" : "Check for new mail"}
          </MenuItem>
          <MenuItem onClick={() => setShowSettings(true)}>Add an account</MenuItem>
          <MenuItem hint="⌘," onClick={() => setShowSettings(true)}>
            Settings
          </MenuItem>
          <MenuItem hint="?" onClick={onShowShortcuts}>
            Keyboard shortcuts
          </MenuItem>
        </WordMenu>
      </div>
    </header>
  );
}
