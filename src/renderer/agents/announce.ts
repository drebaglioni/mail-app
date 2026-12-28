import { useNotice } from "../inbox/notice";

export type AgentChange = {
  agent: string;
  /** The same for changes that can be told as one, such as moves to one tab. */
  kind: string;
  /** What was done to so many emails, such as "moved 3 emails to Receipts". */
  describe: (count: number) => string;
  /** What was changed, to count each email once. */
  ids: string[];
  /** Leaves alone what the user has changed since. */
  undo: () => unknown;
  show?: () => void;
};

let changes: AgentChange[] = [];

async function undoAll(): Promise<void> {
  // Newest first and one by one, because a later one may have changed what an earlier one did
  for (const change of [...changes].reverse()) await change.undo();
}

function tell(text: string, undo?: () => void, show?: () => void): void {
  const run = () => {
    show?.();
    // What they see now may be what they want to take back
    if (undo) tell(text, undo);
  };
  useNotice.getState().showNotice({
    text,
    undo,
    extra: show && { label: "Show", run },
    waitsForUser: true,
  });
}

/**
 * Tells the user what an agent did, with a way to take it back. Whatever else
 * agents do while that is on screen joins it, so nothing goes by unseen.
 */
export function announce(change: AgentChange): void {
  const { notice } = useNotice.getState();
  changes = notice?.undo === undoAll ? [...changes, change] : [change];

  const who = changes.every(({ agent }) => agent === change.agent) ? change.agent : "Your agents";
  const count = new Set(changes.flatMap(({ ids }) => ids)).size;
  const isAlike = changes.every(({ kind }) => kind === change.kind);
  const what = isAlike ? change.describe(count) : `made ${changes.length} changes`;
  tell(`${who} ${what}`, undoAll, count === 1 ? change.show : undefined);
}

/** Leaves it to the user when to look at what an agent wants to show them. */
export function offerToShow(agent: string, what: string, show: () => void): void {
  const { notice } = useNotice.getState();
  // What it has just changed is mostly also what it wants to show
  if (notice?.undo === undoAll) tell(notice.text, undoAll, show);
  else tell(`${agent} wants to show you ${what}`, undefined, show);
}
