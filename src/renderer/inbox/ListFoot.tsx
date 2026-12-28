import { isPlainList, selectInbox, selectThreadedEmails, useAppStore } from "../store";
import { openTab, removeTab } from "./actions";
import { MenuItem, WordMenu } from "./Menu";
import { openPage } from "./page";

function AccountMenu({ onSwitch }: { onSwitch: (accountId: string | null) => void }) {
  const accounts = useAppStore((s) => s.accounts);
  const currentId = useAppStore((s) => s.currentAccountId);
  const expiredIds = useAppStore((s) => s.expiredAccountIds);
  if (accounts.length < 2) return null;

  const current = accounts.find((account) => account.id === currentId);
  return (
    <WordMenu word={current?.email ?? "All accounts"} label="Account">
      <MenuItem isCurrent={!current} onClick={() => onSwitch(null)}>
        All accounts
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

/** The open tab's own choices, if the user can change it. */
function TabItems() {
  const { tabs, activeTabId } = useAppStore(selectInbox);
  const isPlain = useAppStore((s) => isPlainList(s.currentSplitId));
  const tab = tabs.find(({ split }) => split.id === activeTabId)?.split;
  if (!tab || isPlain) return null;
  return (
    <>
      <MenuItem onClick={() => useAppStore.getState().setShowSettings(true, "splits")}>
        Edit {tab.name}
      </MenuItem>
      <MenuItem onClick={() => void removeTab(tab)}>Remove {tab.name}</MenuItem>
      <hr />
    </>
  );
}

export function ListFoot({
  isChecking,
  onCheckMail,
  onSwitchAccount,
}: {
  isChecking: boolean;
  onCheckMail: () => void;
  onSwitchAccount: (accountId: string | null) => void;
}) {
  const { snoozedCount } = useAppStore(selectThreadedEmails);
  const { openSearch, openCompose, setShowSettings } = useAppStore.getState();

  return (
    <footer className="inbox-foot">
      <button onClick={openSearch} title="Search (/)">
        Search
      </button>
      <button onClick={() => openCompose("new")} title="New email (C)">
        New
      </button>
      <i />
      <AccountMenu onSwitch={onSwitchAccount} />
      <WordMenu word="Menu" label="Menu">
        <TabItems />
        <MenuItem onClick={() => openTab("__sent__")}>Sent</MenuItem>
        <MenuItem hint={snoozedCount || undefined} onClick={() => openTab("__snoozed__")}>
          Snoozed
        </MenuItem>
        <hr />
        <MenuItem isDisabled={isChecking} onClick={onCheckMail}>
          {isChecking ? "Checking" : "Check mail"}
        </MenuItem>
        <MenuItem onClick={() => setShowSettings(true)}>Add account</MenuItem>
        <MenuItem hint="⌘," onClick={() => setShowSettings(true)}>
          Settings
        </MenuItem>
        <MenuItem hint="?" onClick={() => openPage("shortcuts")}>
          Shortcuts
        </MenuItem>
      </WordMenu>
    </footer>
  );
}
