import { replaceEqualDeep } from "@tanstack/react-query";
import { create } from "zustand";
import { createSelector } from "reselect";
import { clearPendingLabelUpdates } from "../hooks-bridge";
import { applyOptimisticReads, addOptimisticReads } from "../optimistic-reads";
import type {
  DashboardEmail,
  ComposeMode,
  OutboxStats,
  InboxSplit,
  Snippet,
  ThemePreference,
  InboxDensity,
  InboxDesign,
  SnoozedEmail,
  ScheduledMessageStats,
  SendMessageOptions,
  LocalDraft,
  ComposeAttachmentItem,
  AutomatedCategory,
  AutomatedFilter,
} from "../../shared/types";
import { ALL_ACCOUNTS, InboxDesignSchema, KEEP_BY_DEFAULT_CATEGORIES } from "../../shared/types";
import { senderBucket } from "../../shared/sender-bucket";
import { threadMatchesSplit as threadMatchesSplitShared } from "../utils/split-conditions";
import { buildInbox, type MailGroupId } from "../inbox/inbox-model";
import type {
  AgentProviderConfig,
  AgentTaskInfo,
  AgentProviderRun,
  AgentTaskHistoryEntry,
  ScopedAgentEvent,
  AgentContext,
} from "../../shared/agent-types";

export type SettingsTab =
  | "general"
  | "accounts"
  | "blocked"
  | "calendar"
  | "splits"
  | "signatures"
  | "prompts"
  | "style"
  | "assistant"
  | "memories"
  | "queue"
  | "agents"
  | "connections"
  | "analytics"
  | "extensions"
  | "snippets";

// Draft content for undo-send restoration or local draft editing
export type RestoredDraft = {
  bodyHtml: string;
  bodyText: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  attachments?: ComposeAttachmentItem[];
  /** Its sending was undone, so what it says isn't stored anywhere. */
  isUnsaved?: boolean;
  localDraftId?: string; // Set when editing a local_draft (compose_new_email)
  /** When true, skip auto-focusing the compose editor (e.g. auto-opened pre-existing drafts). */
  skipAutoFocus?: boolean;
};

// Compose state
export type ComposeState = {
  isOpen: boolean;
  mode: ComposeMode;
  replyToEmailId?: string;
  restoredDraft?: RestoredDraft;
} | null;

// Thread representation - a group of emails with the same threadId.
//
// KEEP IN SYNC: EmailRow's memo comparator (src/renderer/components/EmailRow.tsx)
// does field-level equality on this type to skip re-renders when only the
// thread *object identity* changed (groupByThread rebuilds a thread whenever any
// of its emails is replaced). If you add a field here that EmailRow renders, add the
// same field to the comparator — otherwise rows will silently go stale.
export type EmailThread = {
  threadId: string;
  emails: DashboardEmail[];
  latestEmail: DashboardEmail;
  latestReceivedEmail: DashboardEmail;
  latestReceivedDate: number; // Timestamp of latest received (not sent) email, for inbox sorting
  subject: string;
  hasMultipleEmails: boolean;
  // Aggregated status
  isUnread: boolean;
  analysis?: DashboardEmail["analysis"];
  draft?: DashboardEmail["draft"];
  // True when the latest email in the thread is from the user (user already replied)
  userReplied: boolean;
  // Best sender to display (handles edge cases where latestReceivedEmail is from user)
  displaySender: string;
  // User toggle to exclude this thread from bulk archive (Automated tab)
  archiveKept?: boolean;
  archiveKeepOverride?: boolean;
};

// Account representation
export type Account = {
  id: string;
  email: string;
  displayName?: string;
  isPrimary: boolean;
  isConnected: boolean;
};

// Sync status per account
export type SyncStatus = "idle" | "syncing" | "error";

// Agent draft queue item
export type AgentDraftItem = {
  emailId: string;
  subject: string;
  from: string;
  priority: string;
  status: "queued" | "running" | "completed" | "failed";
  startedAt?: number;
  completedAt?: number;
};

// Prefetch progress
export type PrefetchProgress = {
  status: "idle" | "running" | "error";
  queueLength: number;
  currentTask?: {
    emailId: string;
    type: "analysis" | "ask" | "sender-profile" | "agent-draft" | "archive-ready";
  };
  processed: {
    analysis: number;
    senderProfile: number;
    draft: number;
    extensionEnrichment: number;
    archiveReady?: number;
  };
  agentDrafts?: {
    queued: number;
    running: number;
    completed: number;
    failed: number;
    items: AgentDraftItem[];
  };
};

// Background sync progress (for all-mail sync enabling local search)
export type BackgroundSyncProgress = {
  accountId: string;
  status: "idle" | "running" | "completed" | "error";
  synced: number;
  total: number;
  error?: string;
};

// Undo send queue item
export type UndoSendItem = {
  id: string;
  sendOptions: SendMessageOptions & { accountId: string };
  recipients: string; // Display string e.g. "john@example.com"
  scheduledAt: number; // Timestamp when added
  delayMs: number; // Delay before actual send
  archiveThreadId?: string; // If set, archive this thread after the actual send completes
  // Context for reopening the compose UI on undo
  composeContext?: {
    mode: ComposeMode;
    replyToEmailId?: string;
    threadId?: string;
    bodyHtml: string;
    bodyText: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    attachments?: ComposeAttachmentItem[];
    optimisticEmailId?: string; // Remove this phantom email from the store on undo
  };
  /** The drafts in its conversation, which undo puts back. */
  drafts?: Array<Pick<DashboardEmail, "id" | "draft">>;
};

// Undo archive/delete queue item
export type UndoActionItem = {
  id: string;
  type: "archive" | "trash" | "mark-unread" | "star" | "unstar" | "snooze" | "block";
  threadCount: number;
  accountId: string;
  emails: DashboardEmail[];
  scheduledAt: number;
  delayMs: number;
  // For label-based actions (mark-unread, star, unstar):
  // Previous labels per email ID for restoration on undo
  previousLabels?: Record<string, string[]>;
  // For archive actions from archive-ready view:
  // Thread IDs to remove from archive-ready set on execute
  archiveReadyThreadIds?: string[];
  // For snooze undo: thread IDs to unsnooze
  snoozedThreadIds?: string[];
  // For block: the bare sender email that was blocked. The block IPC is
  // deferred (commitAction in UndoActionToast calls emails:block-sender when
  // the timer elapses), and undo within the window simply restores the
  // emails to view — nothing server-side has happened yet.
  blockedSender?: string;
};

interface AppState {
  emails: DashboardEmail[];
  selectedEmailId: string | null;
  selectedThreadId: string | null;
  // Tracks which email within an open thread the user has focused on (clicked/expanded).
  // Keyboard shortcuts (r, R, f, Enter) act on this email when in full view mode.
  focusedThreadEmailId: string | null;
  expandedThreads: Set<string>;
  isLoading: boolean;
  isAnalyzing: boolean;
  error: string | null;
  showSkipped: boolean;
  showSettings: boolean;
  settingsInitialTab: SettingsTab | undefined;

  // Multi-account state
  accounts: Account[];
  currentAccountId: string | null;
  syncStatuses: Map<string, SyncStatus>;

  // Prefetch state
  prefetchProgress: PrefetchProgress;

  // Background sync state (for all-mail sync)
  backgroundSyncProgress: Map<string, BackgroundSyncProgress>;

  // Compose state
  composeState: ComposeState;

  // Inline reply state — tracks whether an inline reply form is active,
  // so the global keyboard handler can close it on Escape before navigating away.
  isInlineReplyOpen: boolean;
  // Which email the inline reply is targeting. Promoted to the store (from local
  // state) so UndoSendToast can atomically update it when replacing optimistic
  // email IDs, preventing the InlineReply from unmounting.
  inlineReplyToEmailId: string | null;

  // Command palette state
  isCommandPaletteOpen: boolean;

  // Search state
  isSearchOpen: boolean;
  activeSearchQuery: string | null;
  activeSearchResults: DashboardEmail[];
  remoteSearchResults: DashboardEmail[];
  remoteSearchStatus: "idle" | "searching" | "complete" | "error";
  remoteSearchError: string | null;
  remoteSearchNextPageToken: string | null;
  remoteSearchLoadingMore: boolean;

  // View mode state
  viewMode: "split" | "full";

  // Sidebar tab state — which sidebar panel group is active
  sidebarTab: "sender" | "email" | "agent";
  availableSidebarTabs: ("sender" | "email" | "agent")[];

  // Network/offline state
  isOnline: boolean;
  outboxStats: OutboxStats;

  // Scheduled send state
  scheduledMessageStats: ScheduledMessageStats;

  // Inbox splits state
  splits: InboxSplit[];
  currentSplitId: string | null;
  splitAssignments: Map<string, string>; // threadId -> splitId for current account
  automatedFilter: AutomatedFilter;

  // Snippets state
  snippets: Snippet[];

  // Theme state
  themePreference: ThemePreference;
  resolvedTheme: "light" | "dark";

  // Inbox density state
  inboxDensity: InboxDensity;
  // null until the setting is read, so the wrong look never flashes up first
  inboxDesign: InboxDesign | null;
  // New look only: the group of automated mail that is unfolded, and the "move
  // to a tab" menu
  openMailGroup: MailGroupId | null;
  showMoveMenu: boolean;

  // Keyboard binding preset
  keyboardBindings: "superhuman" | "gmail";

  // Archive-ready state
  archiveReadyThreadIds: Set<string>;
  archiveReadyReasons: Map<string, string>;

  // Recently replied state — threads keep their position for a grace period after replying
  recentlyRepliedThreadIds: Map<string, number>; // threadId -> timestamp of reply

  // Snooze state
  snoozedThreadIds: Set<string>;
  snoozedThreads: Map<string, SnoozedEmail>; // threadId -> SnoozedEmail
  recentlyUnsnoozedThreadIds: Set<string>; // Threads that just unsnoozed — exempt from exclusive split filtering
  unsnoozedReturnTimes: Map<string, number>; // threadId -> snoozeUntil timestamp (for chronological sorting)
  showSnoozeMenu: boolean;

  // Undo send state
  undoSendDelaySeconds: number;
  undoSendQueue: UndoSendItem[];

  // Send & Archive — when true, the thread is archived after a successful send
  sendAndArchive: boolean;

  // Draft-edit learned notifications
  draftEditLearned: {
    promoted: Array<{ id: string; content: string; scope: string; scopeValue: string | null }>;
    draftMemoriesCreated: number;
    draftMemoryIds: string[];
  } | null;
  // Analysis override learned notifications
  analysisOverrideLearned: {
    promoted: Array<{ id: string; content: string; scope: string; scopeValue: string | null }>;
    draftMemoriesCreated: number;
  } | null;
  highlightMemoryIds: string[];

  // Undo archive/delete state
  undoActionQueue: UndoActionItem[];

  // Auth state — accounts/extensions needing re-authentication
  expiredAccountIds: Set<string>;
  extensionAuthRequired: Map<string, { displayName: string; message?: string }>;
  agentAuthRequired: Map<string, { displayName: string; message?: string }>;

  // Pending removals — email data saved for restoration if offline action fails
  pendingRemovals: Map<string, DashboardEmail[]>;

  // Multi-select state for batch actions
  selectedThreadIds: Set<string>;
  lastSelectedThreadId: string | null; // Anchor for shift-click range selection

  // Agent state
  isAgentPaletteOpen: boolean;
  isAgentsSidebarOpen: boolean;
  selectedAgentIds: string[];
  defaultAgentIds: string[];
  availableProviders: AgentProviderConfig[];
  agentTasks: Record<string, AgentTaskInfo>; // keyed by emailId (or "__global__" for non-email tasks)
  agentTaskIdMap: Record<string, string>; // taskId -> emailId (or "__global__")
  agentTaskHistory: AgentTaskHistoryEntry[];
  globalAgentTaskKey: string | null; // non-null when a non-email agent task is active

  // Local drafts state (new emails composed by agent or user, not tied to threads)
  localDrafts: LocalDraft[];
  selectedDraftId: string | null;

  // Initial sync progress (for progress bar during first sync)
  syncProgress: Record<string, { fetched: number; total: number } | null>;

  // Sent emails state (separate from inbox emails for the Sent view)
  sentEmails: DashboardEmail[];

  setEmails: (emails: DashboardEmail[]) => void;
  // Atomically replace emails for a single account. Use this when refreshing
  // a per-account slice so concurrent refreshes for different accounts don't
  // race on a read-modify-write outside the store. See handleRefresh's
  // fan-out path in unified mode.
  replaceEmailsForAccount: (accountId: string, emails: DashboardEmail[]) => void;
  replaceSentEmailsForAccount: (accountId: string, emails: DashboardEmail[]) => void;
  addEmails: (emails: DashboardEmail[]) => void;
  removeEmails: (emailIds: string[]) => void;
  /** Atomically remove emails and update selection in one render — prevents flicker during archive/trash. */
  removeEmailsAndAdvance: (
    emailIds: string[],
    nextThreadId: string | null,
    nextEmailId: string | null,
  ) => void;
  setSelectedEmailId: (id: string | null) => void;
  setSelectedThreadId: (id: string | null) => void;
  setFocusedThreadEmailId: (id: string | null) => void;
  toggleThreadExpanded: (threadId: string) => void;
  setLoading: (loading: boolean) => void;
  setAnalyzing: (analyzing: boolean) => void;
  setError: (error: string | null) => void;
  setShowSkipped: (show: boolean) => void;
  setShowSettings: (show: boolean, initialTab?: SettingsTab) => void;
  updateEmail: (id: string, updates: Partial<DashboardEmail>) => void;
  // Multi-account actions
  setAccounts: (accounts: Account[]) => void;
  addAccount: (account: Account) => void;
  removeAccount: (accountId: string) => void;
  setCurrentAccountId: (accountId: string | null) => void;
  setSyncStatus: (accountId: string, status: SyncStatus) => void;
  getSyncStatus: (accountId: string) => SyncStatus;

  // Prefetch actions
  setPrefetchProgress: (progress: PrefetchProgress) => void;

  // Background sync actions
  setBackgroundSyncProgress: (progress: BackgroundSyncProgress) => void;
  getBackgroundSyncProgress: (accountId: string) => BackgroundSyncProgress | undefined;

  // Compose actions
  openCompose: (mode: ComposeMode, replyToEmailId?: string, restoredDraft?: RestoredDraft) => void;
  closeCompose: () => void;

  // Inline reply actions
  setInlineReplyOpen: (open: boolean) => void;
  setInlineReplyToEmailId: (id: string | null) => void;

  // Command palette actions
  openCommandPalette: () => void;
  closeCommandPalette: () => void;

  // Find-in-page
  isFindBarOpen: boolean;
  openFindBar: () => void;
  closeFindBar: () => void;

  // Search actions
  openSearch: () => void;
  closeSearch: () => void;
  setActiveSearch: (query: string, results: DashboardEmail[]) => void;
  setActiveSearchResults: (results: DashboardEmail[]) => void;
  clearActiveSearch: () => void;
  removeSearchResult: (emailId: string) => void;
  setRemoteSearchResults: (results: DashboardEmail[]) => void;
  setRemoteSearchError: (error: string) => void;
  setRemoteSearching: () => void;
  setRemoteSearchNextPageToken: (token: string | null) => void;
  appendRemoteSearchResults: (results: DashboardEmail[]) => void;
  setRemoteSearchLoadingMore: (loading: boolean) => void;

  // View mode actions
  setViewMode: (mode: "split" | "full") => void;

  // Sidebar tab actions
  setSidebarTab: (tab: "sender" | "email" | "agent") => void;
  cycleSidebarTab: () => void;
  setAvailableSidebarTabs: (tabs: ("sender" | "email" | "agent")[]) => void;

  // Network/offline actions
  setOnline: (online: boolean) => void;
  setOutboxStats: (stats: OutboxStats) => void;

  // Pending removal actions (for offline archive/trash restoration)
  savePendingRemoval: (emailId: string, emails: DashboardEmail[]) => void;
  restorePendingRemoval: (emailId: string) => void;
  clearPendingRemoval: (emailId: string) => void;

  // Multi-select actions
  toggleThreadSelected: (threadId: string) => void;
  setThreadsSelected: (threadIds: string[]) => void;
  clearSelectedThreads: () => void;
  selectAllThreads: (threadIds: string[]) => void;
  setLastSelectedThreadId: (threadId: string | null) => void;

  // Scheduled send actions
  setScheduledMessageStats: (stats: ScheduledMessageStats) => void;

  // Inbox splits actions
  setSplits: (splits: InboxSplit[]) => void;
  setCurrentSplitId: (id: string | null) => void;
  setAutomatedFilter: (filter: AutomatedFilter) => void;
  setThreadArchiveKeepOverride: (threadId: string, accountId: string, keep: boolean | null) => void;
  setSplitAssignments: (assignments: Array<{ threadId: string; splitId: string }>) => void;
  assignThreadToSplit: (threadId: string, splitId: string) => void;
  clearThreadSplitAssignment: (threadId: string) => void;

  // Snippets actions
  setSnippets: (snippets: Snippet[]) => void;

  // Theme actions
  setThemePreference: (preference: ThemePreference) => void;
  setResolvedTheme: (theme: "light" | "dark") => void;

  // Inbox density actions
  setInboxDensity: (density: InboxDensity) => void;
  setInboxDesign: (design: InboxDesign) => void;
  setOpenMailGroup: (group: MailGroupId | null) => void;
  setShowMoveMenu: (show: boolean) => void;
  setKeyboardBindings: (bindings: "superhuman" | "gmail") => void;

  // Archive-ready actions
  setArchiveReadyThreads: (items: { threadId: string; reason: string }[]) => void;
  removeArchiveReadyThread: (threadId: string) => void;
  clearArchiveReadyThreads: () => void;

  // Recently replied actions
  addRecentlyRepliedThread: (threadId: string) => void;
  removeRecentlyRepliedThread: (threadId: string) => void;

  // Snooze actions
  addSnoozedThread: (snoozedEmail: SnoozedEmail) => void;
  removeSnoozedThread: (threadId: string) => void;
  setSnoozedThreads: (snoozedEmails: SnoozedEmail[]) => void;
  handleThreadUnsnoozed: (threadId: string, returnTime: number) => void;
  addRecentlyUnsnoozedThread: (threadId: string, returnTime?: number) => void;
  removeRecentlyUnsnoozedThread: (threadId: string) => void;
  setShowSnoozeMenu: (show: boolean) => void;

  // Draft-edit learned actions
  setDraftEditLearned: (data: {
    promoted: Array<{ id: string; content: string; scope: string; scopeValue: string | null }>;
    draftMemoriesCreated: number;
    draftMemoryIds: string[];
  }) => void;
  clearDraftEditLearned: () => void;
  // Analysis override learned actions
  setAnalysisOverrideLearned: (data: {
    promoted: Array<{ id: string; content: string; scope: string; scopeValue: string | null }>;
    draftMemoriesCreated: number;
  }) => void;
  clearAnalysisOverrideLearned: () => void;
  setHighlightMemoryIds: (ids: string[]) => void;

  // Undo send actions
  setUndoSendDelay: (seconds: number) => void;
  addUndoSend: (item: Omit<UndoSendItem, "drafts">) => void;
  removeUndoSend: (id: string) => void;

  // Send & Archive action
  setSendAndArchive: (enabled: boolean) => void;

  // Undo archive/delete actions
  addUndoAction: (item: UndoActionItem) => void;
  removeUndoAction: (id: string) => void;

  // Auth actions
  addExpiredAccount: (accountId: string) => void;
  removeExpiredAccount: (accountId: string) => void;
  addExtensionAuthRequired: (extensionId: string, displayName: string, message?: string) => void;
  removeExtensionAuthRequired: (extensionId: string) => void;
  addAgentAuthRequired: (providerId: string, displayName: string, message?: string) => void;
  removeAgentAuthRequired: (providerId: string) => void;

  // Agent actions
  setAgentPaletteOpen: (open: boolean) => void;
  toggleAgentsSidebar: () => void;
  setSelectedAgentIds: (ids: string[]) => void;
  setDefaultAgentIds: (ids: string[]) => void;
  setAvailableProviders: (providers: AgentProviderConfig[]) => void;
  startAgentTask: (
    taskId: string,
    emailId: string,
    providerIds: string[],
    prompt: string,
    context: AgentContext,
  ) => void;
  followUpAgentTask: (emailId: string, prompt: string) => void;
  appendAgentEvent: (taskId: string, event: ScopedAgentEvent) => void;
  // Replay a full agent trace in a single store update (avoids O(n²) from N individual appendAgentEvent calls)
  replayAgentTrace: (
    taskId: string,
    emailId: string,
    providerIds: string[],
    prompt: string,
    context: AgentContext,
    events: ScopedAgentEvent[],
  ) => void;
  completeAgentTask: (taskId: string, summary: string) => void;
  cancelAgentTask: (taskId: string) => void;
  updateAgentTaskId: (emailId: string, newTaskId: string) => void;
  getAgentTaskForEmail: (emailId: string) => AgentTaskInfo | undefined;
  setGlobalAgentTaskKey: (key: string | null) => void;

  // Local drafts actions
  setLocalDrafts: (drafts: LocalDraft[]) => void;
  addLocalDraft: (draft: LocalDraft) => void;
  removeLocalDraft: (draftId: string) => void;
  updateLocalDraft: (draftId: string, updates: Partial<LocalDraft>) => void;
  setSelectedDraftId: (id: string | null) => void;

  // Initial sync progress actions
  setSyncProgress: (accountId: string, progress: { fetched: number; total: number } | null) => void;

  // Sent emails actions
  setSentEmails: (emails: DashboardEmail[]) => void;
  addSentEmails: (emails: DashboardEmail[]) => void;

  // Mark-as-read action (imperative — call from Enter/click handlers directly)
  markThreadAsRead: (threadId: string) => void;
}

type ArchiveKeepMutation = {
  revision: number;
  persisted: boolean | undefined;
  desired: boolean | null;
  running: boolean;
};

const archiveKeepMutations = new Map<string, ArchiveKeepMutation>();

// Part of the page's address, so the first frame is drawn right: see src/main/window.ts
const firstLook = new URLSearchParams(globalThis.location?.search);

export const useAppStore = create<AppState>((set, get) => ({
  emails: [],
  selectedEmailId: null,
  selectedThreadId: null,
  focusedThreadEmailId: null,
  expandedThreads: new Set(),
  isLoading: false,
  isAnalyzing: false,
  error: null,
  showSkipped: false,
  showSettings: false,
  settingsInitialTab: undefined,

  // Multi-account state
  accounts: [],
  currentAccountId: null,
  syncStatuses: new Map(),

  // Prefetch state
  prefetchProgress: {
    status: "idle",
    queueLength: 0,
    processed: { analysis: 0, senderProfile: 0, draft: 0, extensionEnrichment: 0 },
  },

  // Background sync state (for all-mail sync)
  backgroundSyncProgress: new Map(),

  // Initial sync progress
  syncProgress: {},

  // Compose state
  composeState: null,

  // Inline reply state
  isInlineReplyOpen: false,
  inlineReplyToEmailId: null,

  // Command palette state
  isCommandPaletteOpen: false,

  // Find-in-page state
  isFindBarOpen: false,

  // Search state
  isSearchOpen: false,
  activeSearchQuery: null,
  activeSearchResults: [],
  remoteSearchResults: [],
  remoteSearchStatus: "idle",
  remoteSearchError: null,
  remoteSearchNextPageToken: null,
  remoteSearchLoadingMore: false,

  // View mode state - split mode shows sidebar by default
  viewMode: "split",

  // Sidebar tab state
  sidebarTab: "sender",
  availableSidebarTabs: ["sender"],

  // Network/offline state
  isOnline: true,
  outboxStats: { pending: 0, sending: 0, failed: 0, total: 0 },

  // Scheduled send state
  scheduledMessageStats: { scheduled: 0, total: 0 },

  // Inbox splits state
  splits: [],
  currentSplitId: "__people__",
  automatedFilter: { kind: "all" },
  splitAssignments: new Map(),

  // Snippets state
  snippets: [],

  // Theme state
  themePreference: "system",
  resolvedTheme: firstLook.get("theme") === "dark" ? "dark" : "light",

  // Inbox density state
  inboxDensity: "default",
  inboxDesign: InboxDesignSchema.safeParse(firstLook.get("design")).data ?? null,
  openMailGroup: null,
  showMoveMenu: false,

  // Keyboard binding preset
  keyboardBindings: "superhuman",

  // Archive-ready state
  archiveReadyThreadIds: new Set(),
  archiveReadyReasons: new Map(),

  // Recently replied state
  recentlyRepliedThreadIds: new Map(),

  // Snooze state
  snoozedThreadIds: new Set(),
  snoozedThreads: new Map(),
  recentlyUnsnoozedThreadIds: new Set(),
  unsnoozedReturnTimes: new Map(),
  showSnoozeMenu: false,

  // Draft-edit learned state
  draftEditLearned: null,
  analysisOverrideLearned: null,
  highlightMemoryIds: [],

  // Undo send state
  undoSendDelaySeconds: 5,
  undoSendQueue: [],

  // Send & Archive
  sendAndArchive: false,

  // Undo archive/delete state
  undoActionQueue: [],

  // Auth state
  expiredAccountIds: new Set(),
  extensionAuthRequired: new Map(),
  agentAuthRequired: new Map(),

  // Pending removals
  pendingRemovals: new Map(),

  // Multi-select state
  selectedThreadIds: new Set(),
  lastSelectedThreadId: null,

  // Agent state
  isAgentPaletteOpen: false,
  isAgentsSidebarOpen: false,
  selectedAgentIds: [],
  defaultAgentIds: [],
  availableProviders: [],
  agentTasks: {},
  agentTaskIdMap: {},
  agentTaskHistory: [],
  globalAgentTaskKey: null,

  // Local drafts
  localDrafts: [],
  selectedDraftId: null,

  // Sent emails
  sentEmails: [],

  setEmails: (emails) => {
    set((state) => {
      // Suppress emails pending in the undo action queue (archive/trash).
      // Any path that replaces the store (DB reload, fetch) could resurrect
      // emails the user just archived/trashed optimistically.
      const pendingIds = new Set<string>();
      for (const action of state.undoActionQueue) {
        if (action.type === "archive" || action.type === "trash") {
          for (const e of action.emails) pendingIds.add(e.id);
        }
      }
      // Also suppress from pendingRemovals (offline queue path)
      for (const arr of state.pendingRemovals.values()) {
        for (const e of arr) pendingIds.add(e.id);
      }
      const filtered = pendingIds.size > 0 ? emails.filter((e) => !pendingIds.has(e.id)) : emails;
      const patched = applyOptimisticReads(filtered);
      if (
        selectViewMode(state) === "full" &&
        state.selectedEmailId &&
        state.emails.some((e) => e.id === state.selectedEmailId) &&
        !patched.some((e) => e.id === state.selectedEmailId)
      ) {
        return {
          emails: patched,
          viewMode: "split" as const,
          selectedEmailId: null,
          selectedThreadId: null,
        };
      }
      return { emails: patched };
    });
  },
  replaceEmailsForAccount: (accountId, emails) => {
    // Atomic read-modify-write so concurrent calls (e.g. unified-mode refresh
    // fanning out across accounts) don't race. Keeps the same undo /
    // optimistic-read suppression that setEmails uses.
    set((state) => {
      const pendingIds = new Set<string>();
      for (const action of state.undoActionQueue) {
        if (action.type === "archive" || action.type === "trash") {
          for (const e of action.emails) pendingIds.add(e.id);
        }
      }
      for (const arr of state.pendingRemovals.values()) {
        for (const e of arr) pendingIds.add(e.id);
      }
      const incoming = pendingIds.size > 0 ? emails.filter((e) => !pendingIds.has(e.id)) : emails;
      const other = state.emails.filter((e) => e.accountId !== accountId);
      const patched = applyOptimisticReads([...other, ...incoming]);
      if (
        selectViewMode(state) === "full" &&
        state.selectedEmailId &&
        state.emails.some((e) => e.id === state.selectedEmailId) &&
        !patched.some((e) => e.id === state.selectedEmailId)
      ) {
        return {
          emails: patched,
          viewMode: "split" as const,
          selectedEmailId: null,
          selectedThreadId: null,
        };
      }
      return { emails: patched };
    });
  },
  replaceSentEmailsForAccount: (accountId, emails) =>
    set((state) => {
      const other = state.sentEmails.filter((e) => e.accountId !== accountId);
      return { sentEmails: [...other, ...emails] };
    }),
  addEmails: (newEmails) => {
    set((state) => {
      // Suppress emails pending in the undo action queue (archive/trash).
      // Without this, any path that adds emails (DB reload, sync) could
      // resurrect emails the user just archived/trashed optimistically.
      const pendingIds = new Set<string>();
      for (const action of state.undoActionQueue) {
        if (action.type === "archive" || action.type === "trash") {
          for (const e of action.emails) pendingIds.add(e.id);
        }
      }
      for (const arr of state.pendingRemovals.values()) {
        for (const e of arr) pendingIds.add(e.id);
      }
      const filteredNewEmails =
        pendingIds.size > 0 ? newEmails.filter((e) => !pendingIds.has(e.id)) : newEmails;
      // Merge new emails: add new ones, update existing ones (e.g. triage adds analysis)
      const existingMap = new Map(state.emails.map((e) => [e.id, e]));
      const toAdd: DashboardEmail[] = [];
      let isChanged = false;
      for (const email of applyOptimisticReads(filteredNewEmails)) {
        const existing = existingMap.get(email.id);
        if (existing) {
          // Merge: prefer new values but preserve fields that may have been
          // loaded separately (body from prefetch, analysis/draft from triage)
          const { body, analysis, draft, ...rest } = email;
          const merged = replaceEqualDeep(existing, {
            ...existing,
            ...rest,
            ...(body && { body }),
            ...(analysis && { analysis }),
            ...(draft && { draft }),
          });
          if (merged !== existing) isChanged = true;
          existingMap.set(email.id, merged);
        } else {
          toAdd.push(email);
        }
      }
      // Opening a conversation adds its emails again, mostly as they already
      // are. Without this, each time would sort the whole inbox and redraw it.
      if (!isChanged && toAdd.length === 0) return state;
      const updated = state.emails.map((e) => existingMap.get(e.id) ?? e);
      return { emails: [...updated, ...toAdd] };
    });
  },
  removeEmails: (emailIds) =>
    set((state) => {
      const idsToRemove = new Set(emailIds);
      const emails = state.emails.filter((e) => !idsToRemove.has(e.id));
      // If removing the currently selected email while in full view, reset to
      // split so the user isn't stuck on a blank detail pane. The explicit
      // removeEmailsAndAdvance path handles its own selection, but direct
      // removeEmails callers (e.g. UndoSendToast undo) may not.
      if (
        selectViewMode(state) === "full" &&
        state.selectedEmailId &&
        idsToRemove.has(state.selectedEmailId)
      ) {
        return {
          emails,
          viewMode: "split" as const,
          selectedEmailId: null,
          selectedThreadId: null,
        };
      }
      return { emails };
    }),
  removeEmailsAndAdvance: (emailIds, nextThreadId, nextEmailId) =>
    set((state) => {
      const idsToRemove = new Set(emailIds);
      return {
        emails: state.emails.filter((e) => !idsToRemove.has(e.id)),
        selectedThreadId: nextThreadId,
        selectedEmailId: nextEmailId,
      };
    }),
  setSelectedEmailId: (id) => set({ selectedEmailId: id }),
  setSelectedThreadId: (id) => set({ selectedThreadId: id }),
  setFocusedThreadEmailId: (id) => set({ focusedThreadEmailId: id }),
  toggleThreadExpanded: (threadId) =>
    set((state) => {
      const newExpanded = new Set(state.expandedThreads);
      if (newExpanded.has(threadId)) {
        newExpanded.delete(threadId);
      } else {
        newExpanded.add(threadId);
      }
      return { expandedThreads: newExpanded };
    }),
  setLoading: (loading) => set({ isLoading: loading }),
  setAnalyzing: (analyzing) => set({ isAnalyzing: analyzing }),
  setError: (error) => set({ error }),
  setShowSkipped: (show) => set({ showSkipped: show }),
  setShowSettings: (show, initialTab) =>
    set({
      showSettings: show,
      settingsInitialTab: show ? initialTab : undefined,
      highlightMemoryIds: show ? get().highlightMemoryIds : [],
    }),
  updateEmail: (id, updates) =>
    set((state) => ({
      emails: state.emails.map((email) => (email.id === id ? { ...email, ...updates } : email)),
      sentEmails: state.sentEmails.map((email) =>
        email.id === id ? { ...email, ...updates } : email,
      ),
    })),
  // Multi-account actions
  setAccounts: (accounts) =>
    set({
      accounts,
      // Set current to primary or first account if not set. `??` (not `||`)
      // is critical: `||` treats `null` as falsy, which would silently
      // overwrite the user's intentional unified ("All Inboxes") selection
      // every time setAccounts fires — including on re-auth, add account,
      // and remove account. Only undefined (never-set) should fall through.
      currentAccountId:
        get().currentAccountId ?? accounts.find((a) => a.isPrimary)?.id ?? accounts[0]?.id ?? null,
    }),
  addAccount: (account) =>
    set((state) => {
      const exists = state.accounts.some((a) => a.id === account.id);
      if (exists) return state;
      return { accounts: [...state.accounts, account] };
    }),
  removeAccount: (accountId) =>
    set((state) => {
      const newAccounts = state.accounts.filter((a) => a.id !== accountId);
      const newSyncStatuses = new Map(state.syncStatuses);
      newSyncStatuses.delete(accountId);
      const newBackgroundSyncProgress = new Map(state.backgroundSyncProgress);
      newBackgroundSyncProgress.delete(accountId);
      // If removing current account, switch to primary or first
      let newCurrentId = state.currentAccountId;
      if (state.currentAccountId === accountId) {
        newCurrentId = newAccounts.find((a) => a.isPrimary)?.id || newAccounts[0]?.id || null;
      }
      // Drop in-memory emails/sent emails/local drafts for the removed
      // account. The DB cleanup in main happens in removeAccount(accountId),
      // but state.emails / state.sentEmails / state.localDrafts are the
      // source of truth for what the UI renders, so without this the removed
      // account's threads keep rendering until the app restarts.
      const remainingEmails: DashboardEmail[] = [];
      const remainingSentEmails: DashboardEmail[] = [];
      const removedEmailIds = new Set<string>();
      const removedThreadIds = new Set<string>();
      // Walk both emails and sentEmails: a sent-only thread (outgoing
      // message with no reply yet) only exists in sentEmails, so building
      // the removed id sets from state.emails alone would leave its
      // selection pointers stale.
      for (const e of state.emails) {
        if (e.accountId === accountId) {
          removedEmailIds.add(e.id);
          if (e.threadId) removedThreadIds.add(e.threadId);
        } else {
          remainingEmails.push(e);
        }
      }
      for (const e of state.sentEmails) {
        if (e.accountId === accountId) {
          removedEmailIds.add(e.id);
          if (e.threadId) removedThreadIds.add(e.threadId);
        } else {
          remainingSentEmails.push(e);
        }
      }
      const remainingLocalDrafts: LocalDraft[] = [];
      const removedDraftIds = new Set<string>();
      for (const d of state.localDrafts) {
        if (d.accountId === accountId) {
          removedDraftIds.add(d.id);
        } else {
          remainingLocalDrafts.push(d);
        }
      }
      // Clear selection slices that pointed at the removed account's emails/
      // threads/drafts. In unified mode currentAccountId stays null after
      // removal, so the setCurrentAccountId selection-reset path never fires
      // and the right pane would otherwise render a ghost thread or draft.
      const newSelectedThreadIds = new Set<string>();
      for (const tid of state.selectedThreadIds) {
        if (!removedThreadIds.has(tid)) newSelectedThreadIds.add(tid);
      }
      // lastSelectedThreadId is the shift-click range anchor. If the anchor
      // belonged to the removed account, a subsequent shift-click would
      // anchor against a thread that no longer exists.
      const newLastSelectedThreadId =
        state.lastSelectedThreadId && removedThreadIds.has(state.lastSelectedThreadId)
          ? null
          : state.lastSelectedThreadId;
      // Drain pending undo queues for the removed account. UndoActionToast's
      // error-recovery path on a failed batch IPC calls addEmails(failedEmails),
      // which would re-insert this account's emails after the DB is gone.
      // Drop both queues' entries so timers fire on a no-op and the toast
      // never tries to restore them.
      const newUndoActionQueue = state.undoActionQueue.filter((i) => i.accountId !== accountId);
      const newUndoSendQueue = state.undoSendQueue.filter(
        (i) => i.sendOptions.accountId !== accountId,
      );
      return {
        accounts: newAccounts,
        currentAccountId: newCurrentId,
        syncStatuses: newSyncStatuses,
        backgroundSyncProgress: newBackgroundSyncProgress,
        emails: remainingEmails,
        sentEmails: remainingSentEmails,
        localDrafts: remainingLocalDrafts,
        selectedEmailId:
          state.selectedEmailId && removedEmailIds.has(state.selectedEmailId)
            ? null
            : state.selectedEmailId,
        selectedThreadId:
          state.selectedThreadId && removedThreadIds.has(state.selectedThreadId)
            ? null
            : state.selectedThreadId,
        focusedThreadEmailId:
          state.focusedThreadEmailId && removedEmailIds.has(state.focusedThreadEmailId)
            ? null
            : state.focusedThreadEmailId,
        selectedThreadIds: newSelectedThreadIds,
        lastSelectedThreadId: newLastSelectedThreadId,
        selectedDraftId:
          state.selectedDraftId && removedDraftIds.has(state.selectedDraftId)
            ? null
            : state.selectedDraftId,
        undoActionQueue: newUndoActionQueue,
        undoSendQueue: newUndoSendQueue,
      };
    }),
  setCurrentAccountId: (accountId) => {
    // Reset account-scoped and conditionally-rendered splits. Only preserve
    // virtual splits that are always visible regardless of account data.
    // Default to __people__ when resetting (matches main's convention).
    const ALWAYS_VISIBLE_SPLITS = new Set([
      "__people__",
      "__automated__",
      "__uncategorized__",
      "__sent__",
    ]);
    const { currentSplitId, automatedFilter } = get();
    const nextSplitId =
      currentSplitId !== null && !ALWAYS_VISIBLE_SPLITS.has(currentSplitId)
        ? "__people__"
        : currentSplitId;
    const nextAutomatedFilter: AutomatedFilter =
      automatedFilter.kind === "split" ? { kind: "all" } : automatedFilter;
    // Reset ALL per-thread selection state, not just selectedEmailId. Leaving
    // selectedThreadId / focusedThreadEmailId / selectedThreadIds pointing at
    // a thread from the previous account causes stale highlight, stale
    // scroll-to-selected attempts, and (in full view) wedges the right pane
    // until the next user action. The multi-select set across accounts is
    // also meaningless — every batch action is scoped per-account.
    set({
      currentAccountId: accountId,
      selectedEmailId: null,
      selectedThreadId: null,
      focusedThreadEmailId: null,
      selectedThreadIds: new Set<string>(),
      selectedDraftId: null,
      globalAgentTaskKey: null,
      currentSplitId: nextSplitId,
      automatedFilter: nextAutomatedFilter,
      splitAssignments: new Map(),
    });
    // Persist so unified-vs-account selection survives app restart. Same path
    // as inboxDensity/keyboardBindings. Fire-and-forget; UI already updated.
    void window.api.settings.set({ lastSelectedAccountId: accountId });
  },
  setSyncStatus: (accountId, status) =>
    set((state) => {
      // Skip no-op transitions. The main process flips syncing/idle for
      // every periodic sync tick + every sync.now call across every
      // account, so over a long session this fires hundreds of times per
      // minute. Without this guard, each emit replaces the syncStatuses
      // Map reference and notifies every subscriber.
      if (state.syncStatuses.get(accountId) === status) return state;
      const newStatuses = new Map(state.syncStatuses);
      newStatuses.set(accountId, status);
      return { syncStatuses: newStatuses };
    }),
  getSyncStatus: (accountId) => get().syncStatuses.get(accountId) || "idle",

  // Prefetch actions
  setPrefetchProgress: (progress) => set({ prefetchProgress: progress }),

  // Background sync actions
  setBackgroundSyncProgress: (progress) =>
    set((state) => {
      const newProgress = new Map(state.backgroundSyncProgress);
      newProgress.set(progress.accountId, progress);
      return { backgroundSyncProgress: newProgress };
    }),
  getBackgroundSyncProgress: (accountId) => get().backgroundSyncProgress.get(accountId),

  // Initial sync progress actions
  setSyncProgress: (accountId, progress) =>
    set((state) => ({
      syncProgress: { ...state.syncProgress, [accountId]: progress },
    })),

  // Compose actions
  openCompose: (mode, replyToEmailId, restoredDraft) =>
    set({ composeState: { isOpen: true, mode, replyToEmailId, restoredDraft } }),
  closeCompose: () => set({ composeState: null }),

  // Inline reply actions
  setInlineReplyOpen: (open) => set({ isInlineReplyOpen: open }),
  setInlineReplyToEmailId: (id) => set({ inlineReplyToEmailId: id }),

  // Command palette actions
  openCommandPalette: () => set({ isCommandPaletteOpen: true }),
  closeCommandPalette: () => set({ isCommandPaletteOpen: false }),

  // Find-in-page actions
  openFindBar: () => set({ isFindBarOpen: true }),
  closeFindBar: () => set({ isFindBarOpen: false }),

  // Search actions
  openSearch: () => set({ isSearchOpen: true }),
  closeSearch: () => set({ isSearchOpen: false }),
  setActiveSearch: (query, results) =>
    set((state) => ({
      // Show the results, not whatever email happened to be open
      viewMode: "split",
      ...(state.inboxDesign === "new"
        ? { selectedThreadId: null, selectedEmailId: null, selectedThreadIds: new Set() }
        : {}),
      activeSearchQuery: query,
      activeSearchResults: results,
      isSearchOpen: false,
      remoteSearchResults: [],
      remoteSearchStatus: "searching",
      remoteSearchError: null,
      remoteSearchNextPageToken: null,
      remoteSearchLoadingMore: false,
    })),
  setActiveSearchResults: (results) => set({ activeSearchResults: results }),
  clearActiveSearch: () =>
    set({
      activeSearchQuery: null,
      activeSearchResults: [],
      remoteSearchResults: [],
      remoteSearchStatus: "idle",
      remoteSearchError: null,
      remoteSearchNextPageToken: null,
      remoteSearchLoadingMore: false,
    }),
  removeSearchResult: (emailId) =>
    set((state) => ({
      activeSearchResults: state.activeSearchResults.filter((e) => e.id !== emailId),
      remoteSearchResults: state.remoteSearchResults.filter((e) => e.id !== emailId),
    })),
  setRemoteSearchResults: (results) =>
    set((state) => {
      // Deduplicate against local results
      const localIds = new Set(state.activeSearchResults.map((e) => e.id));
      const uniqueRemote = results.filter((e) => !localIds.has(e.id));
      return {
        remoteSearchResults: uniqueRemote,
        remoteSearchStatus: "complete",
        remoteSearchError: null,
      };
    }),
  setRemoteSearchError: (error) =>
    set({
      remoteSearchStatus: "error",
      remoteSearchError: error,
    }),
  setRemoteSearching: () =>
    set({
      remoteSearchStatus: "searching",
      remoteSearchResults: [],
      remoteSearchError: null,
    }),
  setRemoteSearchNextPageToken: (token) => set({ remoteSearchNextPageToken: token }),
  appendRemoteSearchResults: (results) =>
    set((state) => {
      // Deduplicate against existing local + remote results
      const existingIds = new Set([
        ...state.activeSearchResults.map((e) => e.id),
        ...state.remoteSearchResults.map((e) => e.id),
      ]);
      const uniqueNew = results.filter((e) => !existingIds.has(e.id));
      return {
        remoteSearchResults: [...state.remoteSearchResults, ...uniqueNew],
      };
    }),
  setRemoteSearchLoadingMore: (loading) => set({ remoteSearchLoadingMore: loading }),

  // View mode actions
  setViewMode: (mode) => set({ viewMode: mode }),

  // Sidebar tab actions
  setSidebarTab: (tab) => set({ sidebarTab: tab }),
  cycleSidebarTab: () =>
    set((state) => {
      const tabs = state.availableSidebarTabs;
      if (tabs.length <= 1) return state;
      const currentIndex = tabs.indexOf(state.sidebarTab);
      const nextIndex = (currentIndex + 1) % tabs.length;
      return { sidebarTab: tabs[nextIndex] };
    }),
  setAvailableSidebarTabs: (tabs) => set({ availableSidebarTabs: tabs }),

  // Network/offline actions
  setOnline: (online) => set({ isOnline: online }),
  setOutboxStats: (stats) => set({ outboxStats: stats }),

  // Pending removal actions
  savePendingRemoval: (emailId, emails) =>
    set((state) => {
      const next = new Map(state.pendingRemovals);
      next.set(emailId, emails);
      return { pendingRemovals: next };
    }),
  restorePendingRemoval: (emailId) =>
    set((state) => {
      const saved = state.pendingRemovals.get(emailId);
      if (!saved || saved.length === 0) return {};
      const next = new Map(state.pendingRemovals);
      next.delete(emailId);
      const existingIds = new Set(state.emails.map((e) => e.id));
      const toRestore = saved.filter((e) => !existingIds.has(e.id));
      return { pendingRemovals: next, emails: [...state.emails, ...toRestore] };
    }),
  clearPendingRemoval: (emailId) =>
    set((state) => {
      if (!state.pendingRemovals.has(emailId)) return {};
      const next = new Map(state.pendingRemovals);
      next.delete(emailId);
      return { pendingRemovals: next };
    }),

  // Multi-select actions
  toggleThreadSelected: (threadId) =>
    set((state) => {
      const next = new Set(state.selectedThreadIds);
      if (next.has(threadId)) {
        next.delete(threadId);
      } else {
        next.add(threadId);
      }
      return { selectedThreadIds: next, lastSelectedThreadId: threadId };
    }),
  setThreadsSelected: (threadIds) =>
    set(() => ({
      selectedThreadIds: new Set(threadIds),
      lastSelectedThreadId: threadIds.length > 0 ? threadIds[threadIds.length - 1] : null,
    })),
  clearSelectedThreads: () => set({ selectedThreadIds: new Set(), lastSelectedThreadId: null }),
  selectAllThreads: (threadIds) =>
    set(() => ({
      selectedThreadIds: new Set(threadIds),
      lastSelectedThreadId: threadIds.length > 0 ? threadIds[threadIds.length - 1] : null,
    })),
  setLastSelectedThreadId: (threadId) => set({ lastSelectedThreadId: threadId }),

  // Scheduled send actions
  setScheduledMessageStats: (stats) => set({ scheduledMessageStats: stats }),

  // Inbox splits actions
  setSplits: (splits) => set({ splits }),
  setCurrentSplitId: (id) =>
    set({
      currentSplitId: id,
      ...(id === "__automated__" ? { automatedFilter: { kind: "all" } as const } : {}),
    }),
  setAutomatedFilter: (filter) => set({ currentSplitId: "__automated__", automatedFilter: filter }),
  setThreadArchiveKeepOverride: (threadId, accountId, keep) => {
    const matching = get().emails.filter(
      (email) => email.threadId === threadId && email.accountId === accountId,
    );
    if (matching.length === 0) return;
    const mutationKey = `${accountId}\0${threadId}`;
    let mutation = archiveKeepMutations.get(mutationKey);
    if (!mutation) {
      mutation = {
        revision: 0,
        persisted: matching.find((email) => email.archiveKeepOverride !== undefined)
          ?.archiveKeepOverride,
        desired: keep,
        running: false,
      };
      archiveKeepMutations.set(mutationKey, mutation);
    }
    mutation.revision++;
    mutation.desired = keep;
    set((state) => ({
      emails: state.emails.map((email) =>
        email.threadId === threadId && email.accountId === accountId
          ? { ...email, archiveKeepOverride: keep === null ? undefined : keep }
          : email,
      ),
    }));
    if (mutation.running) return;
    mutation.running = true;
    void (async () => {
      while (archiveKeepMutations.get(mutationKey) === mutation) {
        const attemptedRevision = mutation.revision;
        const attemptedKeep = mutation.desired;
        let failure: unknown;
        try {
          const result = (await window.api.splits.setArchiveKeep(
            accountId,
            threadId,
            attemptedKeep,
          )) as { success: boolean; error?: string };
          if (!result.success) failure = result.error ?? "Unknown error";
        } catch (error) {
          failure = error;
        }

        if (failure === undefined) {
          mutation.persisted = attemptedKeep === null ? undefined : attemptedKeep;
        }
        if (mutation.revision !== attemptedRevision) continue;

        archiveKeepMutations.delete(mutationKey);
        if (failure !== undefined) {
          const persisted = mutation.persisted;
          set((state) => ({
            emails: state.emails.map((email) =>
              email.threadId === threadId && email.accountId === accountId
                ? { ...email, archiveKeepOverride: persisted }
                : email,
            ),
          }));
          console.error("Failed to persist Automated Keep override:", failure);
        }
        return;
      }
    })();
  },
  setSplitAssignments: (assignments) =>
    set({
      splitAssignments: new Map(assignments.map((item) => [item.threadId, item.splitId])),
    }),
  assignThreadToSplit: (threadId, splitId) =>
    set((state) => {
      const next = new Map(state.splitAssignments);
      next.set(threadId, splitId);
      return { splitAssignments: next };
    }),
  clearThreadSplitAssignment: (threadId) =>
    set((state) => {
      if (!state.splitAssignments.has(threadId)) return state;
      const next = new Map(state.splitAssignments);
      next.delete(threadId);
      return { splitAssignments: next };
    }),

  // Snippets actions
  setSnippets: (snippets) => set({ snippets }),

  // Theme actions
  setThemePreference: (preference) => set({ themePreference: preference }),
  setResolvedTheme: (theme) => set({ resolvedTheme: theme }),

  // Inbox density actions
  setInboxDensity: (density) => set({ inboxDensity: density }),
  setInboxDesign: (design) => set({ inboxDesign: design }),
  setOpenMailGroup: (group) => set({ openMailGroup: group }),
  setShowMoveMenu: (show) => set({ showMoveMenu: show }),
  setKeyboardBindings: (bindings) => set({ keyboardBindings: bindings }),

  // Archive-ready actions
  setArchiveReadyThreads: (items) =>
    set(() => {
      const newIds = new Set<string>();
      const newReasons = new Map<string, string>();
      for (const item of items) {
        newIds.add(item.threadId);
        newReasons.set(item.threadId, item.reason);
      }
      return { archiveReadyThreadIds: newIds, archiveReadyReasons: newReasons };
    }),
  removeArchiveReadyThread: (threadId) =>
    set((state) => {
      const newIds = new Set(state.archiveReadyThreadIds);
      newIds.delete(threadId);
      const newReasons = new Map(state.archiveReadyReasons);
      newReasons.delete(threadId);
      return { archiveReadyThreadIds: newIds, archiveReadyReasons: newReasons };
    }),
  clearArchiveReadyThreads: () =>
    set({ archiveReadyThreadIds: new Set(), archiveReadyReasons: new Map() }),

  // Recently replied actions
  addRecentlyRepliedThread: (threadId) =>
    set((state) => {
      const newMap = new Map(state.recentlyRepliedThreadIds);
      newMap.set(threadId, Date.now());
      return { recentlyRepliedThreadIds: newMap };
    }),
  removeRecentlyRepliedThread: (threadId) =>
    set((state) => {
      if (!state.recentlyRepliedThreadIds.has(threadId)) return state;
      const newMap = new Map(state.recentlyRepliedThreadIds);
      newMap.delete(threadId);
      return { recentlyRepliedThreadIds: newMap };
    }),

  // Snooze actions
  addSnoozedThread: (snoozedEmail) =>
    set((state) => {
      const newIds = new Set(state.snoozedThreadIds);
      newIds.add(snoozedEmail.threadId);
      const newMap = new Map(state.snoozedThreads);
      newMap.set(snoozedEmail.threadId, snoozedEmail);
      return { snoozedThreadIds: newIds, snoozedThreads: newMap };
    }),
  removeSnoozedThread: (threadId) =>
    set((state) => {
      const newIds = new Set(state.snoozedThreadIds);
      newIds.delete(threadId);
      const newMap = new Map(state.snoozedThreads);
      newMap.delete(threadId);
      return { snoozedThreadIds: newIds, snoozedThreads: newMap };
    }),
  setSnoozedThreads: (snoozedEmails) =>
    set((state) => {
      const newIds = new Set<string>();
      const newMap = new Map<string, SnoozedEmail>();
      for (const se of snoozedEmails) {
        newIds.add(se.threadId);
        newMap.set(se.threadId, se);
      }
      // Avoid creating new Set reference if contents are identical — prevents
      // useThreadedEmails memo invalidation on EmailList remount.
      const oldIds = state.snoozedThreadIds;
      const sameIds = oldIds.size === newIds.size && [...newIds].every((id) => oldIds.has(id));
      return {
        snoozedThreadIds: sameIds ? oldIds : newIds,
        snoozedThreads: newMap,
      };
    }),
  // Atomic remove-from-snoozed + add-to-recently-unsnoozed in a single set() call
  // to prevent race conditions where separate set() calls could be interleaved
  handleThreadUnsnoozed: (threadId, returnTime) =>
    set((state) => {
      const newSnoozedIds = new Set(state.snoozedThreadIds);
      newSnoozedIds.delete(threadId);
      const newSnoozedMap = new Map(state.snoozedThreads);
      newSnoozedMap.delete(threadId);
      const newRecentIds = new Set(state.recentlyUnsnoozedThreadIds);
      newRecentIds.add(threadId);
      const newReturnTimes = new Map(state.unsnoozedReturnTimes);
      newReturnTimes.set(threadId, returnTime);
      return {
        snoozedThreadIds: newSnoozedIds,
        snoozedThreads: newSnoozedMap,
        recentlyUnsnoozedThreadIds: newRecentIds,
        unsnoozedReturnTimes: newReturnTimes,
      };
    }),
  addRecentlyUnsnoozedThread: (threadId, returnTime) =>
    set((state) => {
      const newIds = new Set(state.recentlyUnsnoozedThreadIds);
      newIds.add(threadId);
      const newTimes = new Map(state.unsnoozedReturnTimes);
      if (returnTime !== undefined) {
        newTimes.set(threadId, returnTime);
      }
      return { recentlyUnsnoozedThreadIds: newIds, unsnoozedReturnTimes: newTimes };
    }),
  removeRecentlyUnsnoozedThread: (threadId) =>
    set((state) => {
      if (!state.recentlyUnsnoozedThreadIds.has(threadId)) return state;
      const newIds = new Set(state.recentlyUnsnoozedThreadIds);
      newIds.delete(threadId);
      const newTimes = new Map(state.unsnoozedReturnTimes);
      newTimes.delete(threadId);
      return { recentlyUnsnoozedThreadIds: newIds, unsnoozedReturnTimes: newTimes };
    }),
  setShowSnoozeMenu: (show) => set({ showSnoozeMenu: show }),

  // Draft-edit learned actions
  setDraftEditLearned: (data) => set({ draftEditLearned: data }),
  clearDraftEditLearned: () => set({ draftEditLearned: null }),
  // Analysis override learned actions
  setAnalysisOverrideLearned: (data) => set({ analysisOverrideLearned: data }),
  clearAnalysisOverrideLearned: () => set({ analysisOverrideLearned: null }),
  setHighlightMemoryIds: (ids) => set({ highlightMemoryIds: ids }),

  // Undo send actions
  setUndoSendDelay: (seconds) => set({ undoSendDelaySeconds: seconds }),
  setSendAndArchive: (enabled) => set({ sendAndArchive: enabled }),
  addUndoSend: (item) =>
    set((state) => {
      const threadId = item.composeContext?.threadId;
      const drafts = state.emails
        .filter((email) => email.draft && email.threadId === threadId)
        .map(({ id, draft }) => ({ id, draft }));
      return { undoSendQueue: [...state.undoSendQueue, { ...item, drafts }] };
    }),
  removeUndoSend: (id) =>
    set((state) => ({ undoSendQueue: state.undoSendQueue.filter((i) => i.id !== id) })),

  // Undo archive/delete actions — merges rapid-fire operations of the same
  // type into a single undo action so one toast shows "N threads archived"
  // instead of stacking separate toasts. The timer resets on each merge so
  // you get 5s after the last action. Different types (e.g. archive then
  // trash) or different accounts remain separate items.
  addUndoAction: (item) =>
    set((state) => {
      // Block actions never merge — each toast is sender-specific and the undo
      // path needs the exact senderEmail. Keep them as separate items.
      const existing =
        item.type === "block"
          ? undefined
          : state.undoActionQueue.find(
              (i) =>
                i.type === item.type &&
                i.accountId === item.accountId &&
                // Don't merge into an item whose timer has already elapsed —
                // it is executing or about to execute; treat the new press as a fresh action.
                i.scheduledAt + i.delayMs > Date.now(),
            );
      if (existing) {
        const merged: UndoActionItem = {
          ...existing,
          emails: [...existing.emails, ...item.emails],
          threadCount: existing.threadCount + item.threadCount,
          scheduledAt: Date.now(),
          archiveReadyThreadIds:
            existing.archiveReadyThreadIds || item.archiveReadyThreadIds
              ? [...(existing.archiveReadyThreadIds || []), ...(item.archiveReadyThreadIds || [])]
              : undefined,
          previousLabels:
            existing.previousLabels || item.previousLabels
              ? { ...(existing.previousLabels || {}), ...(item.previousLabels || {}) }
              : undefined,
          snoozedThreadIds:
            existing.snoozedThreadIds || item.snoozedThreadIds
              ? [...(existing.snoozedThreadIds || []), ...(item.snoozedThreadIds || [])]
              : undefined,
        };
        return {
          undoActionQueue: state.undoActionQueue.map((i) => (i.id === existing.id ? merged : i)),
        };
      }
      return { undoActionQueue: [...state.undoActionQueue, item] };
    }),
  removeUndoAction: (id) =>
    set((state) => ({ undoActionQueue: state.undoActionQueue.filter((i) => i.id !== id) })),

  // Auth actions
  addExpiredAccount: (accountId) =>
    set((state) => {
      const newSet = new Set(state.expiredAccountIds);
      newSet.add(accountId);
      return {
        expiredAccountIds: newSet,
        accounts: state.accounts.map((account) =>
          account.id === accountId ? { ...account, isConnected: false } : account,
        ),
      };
    }),
  removeExpiredAccount: (accountId) =>
    set((state) => {
      const newSet = new Set(state.expiredAccountIds);
      newSet.delete(accountId);
      return { expiredAccountIds: newSet };
    }),
  addExtensionAuthRequired: (extensionId, displayName, message) =>
    set((state) => {
      const newMap = new Map(state.extensionAuthRequired);
      newMap.set(extensionId, { displayName, message });
      return { extensionAuthRequired: newMap };
    }),
  removeExtensionAuthRequired: (extensionId) =>
    set((state) => {
      const newMap = new Map(state.extensionAuthRequired);
      newMap.delete(extensionId);
      return { extensionAuthRequired: newMap };
    }),
  addAgentAuthRequired: (providerId, displayName, message) =>
    set((state) => {
      const newMap = new Map(state.agentAuthRequired);
      newMap.set(providerId, { displayName, message });
      return { agentAuthRequired: newMap };
    }),
  removeAgentAuthRequired: (providerId) =>
    set((state) => {
      const newMap = new Map(state.agentAuthRequired);
      newMap.delete(providerId);
      return { agentAuthRequired: newMap };
    }),

  // Agent actions
  setAgentPaletteOpen: (open) => set({ isAgentPaletteOpen: open }),
  toggleAgentsSidebar: () => set((state) => ({ isAgentsSidebarOpen: !state.isAgentsSidebarOpen })),
  setSelectedAgentIds: (ids) => set({ selectedAgentIds: ids }),
  setDefaultAgentIds: (ids) => set({ defaultAgentIds: ids }),
  setAvailableProviders: (providers) => set({ availableProviders: providers }),

  startAgentTask: (taskId, emailId, providerIds, prompt, context) => {
    const runs: Record<string, AgentProviderRun> = {};
    for (const id of providerIds) {
      runs[id] = { status: "running", events: [] };
    }
    set((state) => {
      // Clean up old taskId mapping for this email to prevent stale event routing
      const newMap = { ...state.agentTaskIdMap };
      const oldTask = state.agentTasks[emailId];
      if (oldTask) {
        delete newMap[oldTask.taskId];
      }
      newMap[taskId] = emailId;
      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { taskId, emailId, providerIds, prompt, context, status: "running", runs },
        },
        agentTaskIdMap: newMap,
        sidebarTab: "agent" as const,
      };
    });
  },

  followUpAgentTask: (emailId, prompt) =>
    set((state) => {
      const task = state.agentTasks[emailId];
      if (!task) return {};

      // Extract providerConversationIds from runs and persist in context
      // so they survive across follow-up cycles
      const providerConversationIds: Record<string, string> = {
        ...task.context.providerConversationIds,
      };

      const updatedRuns = { ...task.runs };
      for (const [id, run] of Object.entries(updatedRuns)) {
        if (run.providerConversationId) {
          providerConversationIds[id] = run.providerConversationId;
        }
        updatedRuns[id] = {
          ...run,
          status: "running",
          events: [...run.events, { type: "user_message" as const, text: prompt, providerId: id }],
        };
      }

      const updatedContext = {
        ...task.context,
        providerConversationIds,
      };

      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { ...task, status: "running", context: updatedContext, runs: updatedRuns },
        },
      };
    }),

  appendAgentEvent: (taskId, event) =>
    set((state) => {
      const emailId = state.agentTaskIdMap[taskId];
      if (!emailId) return {};

      const task = state.agentTasks[emailId];
      if (!task) return {};

      const providerId = event.providerId ?? task.providerIds[0];
      if (!providerId) return {};

      const run = task.runs[providerId];
      if (!run) return {};

      const updatedRun: AgentProviderRun = { ...run, events: [...run.events, event] };

      // Capture remote conversation ID for follow-ups
      if (event.providerConversationId) {
        updatedRun.providerConversationId = event.providerConversationId;
      }

      // Nested sub-agent events (nestedRunId set) are appended to the events
      // array for rendering inside the parent tool call card, but must NOT
      // change the parent run's status — the sub-agent completing doesn't
      // mean the orchestrating agent (e.g. Claude) is done.
      if (!event.nestedRunId) {
        if (event.type === "confirmation_required") {
          updatedRun.pendingConfirmation = {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            description: event.description,
            input: event.input,
          };
          updatedRun.status = "pending_approval";
        } else if (event.type === "state") {
          updatedRun.status = event.state;
          if (event.state !== "pending_approval") {
            updatedRun.pendingConfirmation = undefined;
          }
        } else if (event.type === "error") {
          updatedRun.status = "failed";
        } else if (event.type === "done") {
          updatedRun.status = "completed";
        }
      }

      const updatedRuns = { ...task.runs, [providerId]: updatedRun };

      // Derive overall task status from all runs
      const allRuns = Object.values(updatedRuns);
      let taskStatus = task.status;
      if (allRuns.every((r) => r.status === "completed")) {
        taskStatus = "completed";
      } else if (allRuns.some((r) => r.status === "failed")) {
        taskStatus = "failed";
      } else if (allRuns.some((r) => r.status === "pending_approval")) {
        taskStatus = "pending_approval";
      } else if (task.status === "pending_approval") {
        // The user has answered, so it goes on
        taskStatus = "running";
      }

      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { ...task, runs: updatedRuns, status: taskStatus },
        },
      };
    }),

  replayAgentTrace: (taskId, emailId, providerIds, prompt, context, events) =>
    set((state) => {
      // Build runs with all events in one pass (avoids N separate appendAgentEvent calls)
      const runs: Record<string, AgentProviderRun> = {};
      for (const id of providerIds) {
        runs[id] = { status: "running", events: [] };
      }

      // Truncate large string values in events to prevent storing 100MB+ of
      // email body data. The full data lives in the DB; this is just for display.
      const MAX_STR_LEN = 5_000;
      const truncateValue = (val: unknown): unknown => {
        if (typeof val === "string") {
          return val.length > MAX_STR_LEN ? val.slice(0, MAX_STR_LEN) + "\n…[truncated]" : val;
        }
        if (Array.isArray(val)) return val.map(truncateValue);
        if (val && typeof val === "object") {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(val)) {
            out[k] = truncateValue(v);
          }
          return out;
        }
        return val;
      };

      for (const rawEvent of events) {
        // Shallow-clone and truncate large payloads in tool_call_start/end events
        let event = rawEvent;
        if (rawEvent.type === "tool_call_start" && rawEvent.input) {
          event = { ...rawEvent, input: truncateValue(rawEvent.input) };
        } else if (rawEvent.type === "tool_call_end" && rawEvent.result !== undefined) {
          event = { ...rawEvent, result: truncateValue(rawEvent.result) };
        }
        const providerId = event.providerId ?? providerIds[0];
        if (!providerId || !runs[providerId]) continue;
        const run = runs[providerId];
        run.events.push(event);

        if (event.providerConversationId) {
          run.providerConversationId = event.providerConversationId;
        }

        if (!event.nestedRunId) {
          if (event.type === "confirmation_required") {
            run.pendingConfirmation = {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              description: event.description,
              input: event.input,
            };
            run.status = "pending_approval";
          } else if (event.type === "state") {
            run.status = event.state;
            if (event.state !== "pending_approval") {
              run.pendingConfirmation = undefined;
            }
          } else if (event.type === "error") {
            run.status = "failed";
          } else if (event.type === "done") {
            run.status = "completed";
          }
        }
      }

      // Derive overall task status
      const allRuns = Object.values(runs);
      let taskStatus: AgentTaskInfo["status"] = "running";
      if (allRuns.every((r) => r.status === "completed")) {
        taskStatus = "completed";
      } else if (allRuns.some((r) => r.status === "failed")) {
        taskStatus = "failed";
      } else if (allRuns.some((r) => r.status === "pending_approval")) {
        taskStatus = "pending_approval";
      }

      // Clean up old taskId mapping
      const newMap = { ...state.agentTaskIdMap };
      const oldTask = state.agentTasks[emailId];
      if (oldTask) {
        delete newMap[oldTask.taskId];
      }
      newMap[taskId] = emailId;

      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { taskId, emailId, providerIds, prompt, context, status: taskStatus, runs },
        },
        agentTaskIdMap: newMap,
        sidebarTab: "agent" as const,
      };
    }),

  completeAgentTask: (taskId, summary) =>
    set((state) => {
      const emailId = state.agentTaskIdMap[taskId];
      if (!emailId) return {};

      const task = state.agentTasks[emailId];
      if (!task || task.status === "completed") return {};

      const entry: AgentTaskHistoryEntry = {
        taskId: task.taskId,
        providerIds: task.providerIds,
        prompt: task.prompt,
        timestamp: Date.now(),
        status: "completed",
        summary,
      };
      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { ...task, status: "completed" },
        },
        agentTaskHistory: [...state.agentTaskHistory, entry],
        // Keep globalAgentTaskKey so the user can return to the completed task
        // from the inbox view (Esc back to no-email-selected state).
      };
    }),

  cancelAgentTask: (taskId) =>
    set((state) => {
      const emailId = state.agentTaskIdMap[taskId];
      if (!emailId) return {};

      const task = state.agentTasks[emailId];
      if (!task || task.status === "cancelled" || task.status === "completed") return {};

      const entry: AgentTaskHistoryEntry = {
        taskId: task.taskId,
        providerIds: task.providerIds,
        prompt: task.prompt,
        timestamp: Date.now(),
        status: "cancelled",
      };
      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { ...task, status: "cancelled" },
        },
        agentTaskHistory: [...state.agentTaskHistory, entry],
        // Keep globalAgentTaskKey so the user can return to the cancelled task
      };
    }),

  updateAgentTaskId: (emailId, newTaskId) =>
    set((state) => {
      const task = state.agentTasks[emailId];
      if (!task) return {};
      // Remove old mapping, add new one
      const { [task.taskId]: _, ...restMap } = state.agentTaskIdMap;
      return {
        agentTasks: {
          ...state.agentTasks,
          [emailId]: { ...task, taskId: newTaskId },
        },
        agentTaskIdMap: { ...restMap, [newTaskId]: emailId },
      };
    }),

  getAgentTaskForEmail: (emailId) => get().agentTasks[emailId],
  setGlobalAgentTaskKey: (key) => set({ globalAgentTaskKey: key }),

  // Local drafts actions
  setLocalDrafts: (drafts) => set({ localDrafts: drafts }),
  addLocalDraft: (draft) => set((state) => ({ localDrafts: [draft, ...state.localDrafts] })),
  removeLocalDraft: (draftId) =>
    set((state) => ({ localDrafts: state.localDrafts.filter((d) => d.id !== draftId) })),
  updateLocalDraft: (draftId, updates) =>
    set((state) => ({
      localDrafts: state.localDrafts.map((d) => (d.id === draftId ? { ...d, ...updates } : d)),
    })),
  setSelectedDraftId: (id) => set({ selectedDraftId: id }),

  // Sent emails actions
  setSentEmails: (emails) => set({ sentEmails: emails }),
  addSentEmails: (newEmails) =>
    set((state) => {
      const existingIds = new Set(state.sentEmails.map((e) => e.id));
      const uniqueNew = newEmails.filter((e) => !existingIds.has(e.id));
      if (uniqueNew.length === 0) return state;
      return { sentEmails: [...uniqueNew, ...state.sentEmails] };
    }),

  markThreadAsRead: (threadId) => {
    const state = get();
    const threadEmails = state.emails.filter((e) => e.threadId === threadId);
    const unreadEmails = threadEmails.filter((e) => e.labelIds?.includes("UNREAD"));
    if (unreadEmails.length === 0) return;

    // Derive the target account from the thread itself, not from the global
    // currentAccountId. In unified ("All Inboxes") mode currentAccountId is
    // null, so the previous early-return broke the most fundamental
    // interaction (opening an email in unified mode wouldn't mark it read on
    // Gmail). The thread's emails always carry their owning accountId.
    const accountId = state.currentAccountId ?? threadEmails[0]?.accountId;
    if (!accountId) return;

    const unreadIds = new Set(unreadEmails.map((e) => e.id));

    // Register these IDs as optimistically read. This guard persists across
    // ANY store mutation (setEmails, addEmails, sync buffer flush) so stale
    // data from the DB or sync events can never revert the mark-as-read.
    addOptimisticReads(unreadIds);

    // Also clear any already-buffered stale label updates in the sync buffer.
    clearPendingLabelUpdates(unreadIds);

    // Optimistic store update — synchronous, before any rendering
    set((s) => ({
      emails: s.emails.map((email) =>
        unreadIds.has(email.id)
          ? { ...email, labelIds: (email.labelIds || ["INBOX"]).filter((l) => l !== "UNREAD") }
          : email,
      ),
      sentEmails: s.sentEmails.map((email) =>
        unreadIds.has(email.id)
          ? { ...email, labelIds: (email.labelIds || ["INBOX"]).filter((l) => l !== "UNREAD") }
          : email,
      ),
    }));

    // Fire-and-forget Gmail API calls. Route each per its own account so a
    // unified-view thread on account B uses B's credentials, not whatever
    // happened to be selected globally.
    for (const email of unreadEmails) {
      const emailAccountId = email.accountId ?? accountId;
      window.api.emails.setRead(email.id, emailAccountId, true).catch((err: Error) => {
        console.error("Failed to mark email as read:", err);
      });
    }
  },
}));

// Expose store for E2E tests
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__ZUSTAND_STORE__ = useAppStore;
}

/**
 * Collect a safe snapshot of app state for crash reporting.
 * Only includes aggregate/boolean values — no PII, no account IDs, no email content.
 */
export function getAppStateSnapshot(): Record<string, unknown> {
  const s = useAppStore.getState();
  const state: Record<string, unknown> = {};

  state.email_count = s.emails.length;
  state.has_selected_email = s.selectedEmailId != null;
  state.has_selected_thread = s.selectedThreadId != null;
  state.account_count = s.accounts.length;
  state.is_loading = s.isLoading;
  state.is_analyzing = s.isAnalyzing;
  state.has_error = s.error != null;
  state.show_settings = s.showSettings;
  state.view_mode = selectViewMode(s);
  state.is_online = s.isOnline;
  state.is_search_open = s.isSearchOpen;
  state.has_active_query = s.activeSearchQuery != null;
  state.compose_state = s.composeState ? "open" : null;
  state.is_inline_reply_open = s.isInlineReplyOpen;

  // Aggregate sync status counts only — no per-account IDs
  const syncValues = [...s.syncStatuses.values()];
  state.sync_account_count = syncValues.length;
  state.sync_status_summary = {
    syncing: syncValues.filter((v) => v === "syncing").length,
    idle: syncValues.filter((v) => v === "idle").length,
    error: syncValues.filter((v) => v === "error").length,
  };

  state.prefetch = {
    status: s.prefetchProgress.status,
    queue_length: s.prefetchProgress.queueLength,
    processed: s.prefetchProgress.processed,
  };

  if (s.outboxStats) {
    state.outbox = {
      pending: s.outboxStats.pending,
      sending: s.outboxStats.sending,
      failed: s.outboxStats.failed,
      total: s.outboxStats.total,
    };
  }

  state.expired_account_count = s.expiredAccountIds.size;

  return state;
}

// Check if an email is sent by the user (not received)
function isSentEmail(
  email: DashboardEmail,
  currentUserEmail?: string,
  userEmailByAccount?: Map<string, string>,
): boolean {
  // Check labelIds first (most reliable).
  if (email.labelIds?.includes("SENT")) {
    return true;
  }

  // Fall back to comparing the from-field against the user's address.
  // Prefer the per-account map (correct in both single-account and unified
  // "All Inboxes" mode); fall back to the explicit currentUserEmail for
  // single-account callers that don't pass a map.
  const userEmail =
    (email.accountId ? userEmailByAccount?.get(email.accountId) : undefined) ?? currentUserEmail;
  if (!userEmail) return false;

  const fromLower = email.from.toLowerCase();
  const userEmailLower = userEmail.toLowerCase();
  // Extract email from "Name <email>" format if present
  const emailMatch = fromLower.match(/<([^>]+)>/) || [null, fromLower];
  const fromEmail = emailMatch[1] || fromLower;
  return fromEmail.trim() === userEmailLower.trim();
}

// Missing or malformed dates become 0. A NaN would make the sort comparators
// below return NaN, which Array.sort treats as "no preference" and scrambles the
// threads around it. 0 sends bad-date threads to the end, where they do no harm.
function toTimestamp(date: string): number {
  const ts = new Date(date).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

function buildThread(
  threadId: string,
  members: DashboardEmail[],
  currentUserEmail?: string,
  userEmailByAccount?: Map<string, string>,
): EmailThread {
  // Parse each date once rather than in every sort comparison.
  const timestamps = new Map(members.map((e) => [e.id, toTimestamp(e.date)]));

  // Sort emails within thread by date (oldest first for conversation view)
  const threadEmails = [...members].sort((a, b) => timestamps.get(a.id)! - timestamps.get(b.id)!);

  const latestEmail = threadEmails[threadEmails.length - 1];

  // Find the latest RECEIVED email (not sent by user) for inbox sorting
  const receivedEmails = threadEmails.filter(
    (e) => !isSentEmail(e, currentUserEmail, userEmailByAccount),
  );
  const latestReceivedEmail =
    receivedEmails.length > 0 ? receivedEmails[receivedEmails.length - 1] : latestEmail; // Fallback to latest if all are sent

  // Determine if the user was the last to reply
  const userReplied = isSentEmail(latestEmail, currentUserEmail);

  // Find the best sender to display - last person who isn't the current user.
  // Handles edge cases where latestReceivedEmail falls back to the user's own email
  // (e.g., thread with only sent emails, or emails missing SENT label).
  let displaySender: string;
  if (!isSentEmail(latestReceivedEmail, currentUserEmail)) {
    displaySender = latestReceivedEmail.from;
  } else {
    // latestReceivedEmail is from user - find any non-self email
    const nonSelfEmail = [...threadEmails]
      .reverse()
      .find((e) => !isSentEmail(e, currentUserEmail, userEmailByAccount));
    if (nonSelfEmail) {
      displaySender = nonSelfEmail.from;
    } else {
      // All emails are from user - show the recipient instead
      displaySender = latestEmail.to;
    }
  }

  // Use the latest RECEIVED email's analysis/draft status for the thread
  // This ensures sent replies don't reset the thread's analyzed status
  // For drafts, check all emails in the thread — the agent may draft on
  // an email that isn't the latestReceivedEmail.
  const threadDraft = latestReceivedEmail.draft ?? threadEmails.find((e) => e.draft)?.draft;

  return {
    threadId,
    emails: threadEmails,
    latestEmail,
    latestReceivedEmail,
    latestReceivedDate: timestamps.get(latestReceivedEmail.id)!,
    // Use oldest email's subject. Strip Re: if the oldest email is a reply
    // (has inReplyTo, or subject starts with Re: for pre-backfill data).
    // Fwd: is never stripped — a forward IS the original from the recipient's view.
    subject:
      threadEmails[0].inReplyTo || /^Re:\s/i.test(threadEmails[0].subject)
        ? threadEmails[0].subject.replace(/^(Re:\s*)+/i, "")
        : threadEmails[0].subject,
    hasMultipleEmails: threadEmails.length > 1,
    isUnread: threadEmails.some((e) => e.labelIds?.includes("UNREAD")),
    analysis: latestReceivedEmail.analysis,
    draft: threadDraft,
    userReplied,
    displaySender,
    archiveKeepOverride:
      latestReceivedEmail.archiveKeepOverride ??
      threadEmails.find((email) => email.archiveKeepOverride !== undefined)?.archiveKeepOverride,
  };
}

// The last thread built from each group of emails, keyed by the group's first
// email. Store updates replace the emails they change and keep the rest, so if
// every member is the same object the thread is unchanged and can be reused.
// Weak keys let entries go when their emails leave the store.
const builtThreads = new WeakMap<
  DashboardEmail,
  {
    members: DashboardEmail[];
    currentUserEmail?: string;
    userEmailByAccount?: Map<string, string>;
    thread: EmailThread;
  }
>();

function reuseOrBuildThread(
  threadId: string,
  members: DashboardEmail[],
  currentUserEmail?: string,
  userEmailByAccount?: Map<string, string>,
): EmailThread {
  const built = builtThreads.get(members[0]);
  if (
    built &&
    built.currentUserEmail === currentUserEmail &&
    built.userEmailByAccount === userEmailByAccount &&
    built.members.length === members.length &&
    built.members.every((email, i) => email === members[i])
  ) {
    return built.thread;
  }
  const thread = buildThread(threadId, members, currentUserEmail, userEmailByAccount);
  builtThreads.set(members[0], { members, currentUserEmail, userEmailByAccount, thread });
  return thread;
}

// Helper to group emails by thread.
// `currentUserEmail` is the single-account "Me" address; in unified mode it's
// undefined and the per-account map below handles "Me" detection per email.
// `userEmailByAccount` maps accountId → user email so sent-detection works
// for emails from any account in the input (used by unified inbox).
export function groupByThread(
  emails: DashboardEmail[],
  currentUserEmail?: string,
  userEmailByAccount?: Map<string, string>,
): EmailThread[] {
  const membersByThread = new Map<string, DashboardEmail[]>();
  for (const email of emails) {
    const members = membersByThread.get(email.threadId);
    if (members) members.push(email);
    else membersByThread.set(email.threadId, [email]);
  }

  const threads: EmailThread[] = [];
  for (const [threadId, members] of membersByThread) {
    threads.push(reuseOrBuildThread(threadId, members, currentUserEmail, userEmailByAccount));
  }

  // Sort threads by latest RECEIVED email date (most recent first)
  // This ensures sent replies don't bump threads to the top
  threads.sort((a, b) => b.latestReceivedDate - a.latestReceivedDate);

  return threads;
}

// Grace period (ms) before a recently-replied thread moves to "skipped".
// Keeps the thread in place so the user can naturally move to the next email.
const REPLY_GRACE_PERIOD_MS = 3 * 60 * 1000; // 3 minutes

// Per-account "Me" addresses for sent detection. Needed in unified ("All
// Inboxes") mode, where currentAccountId is null and there is no single "Me".
const selectUserEmailByAccount = createSelector(
  (state: AppState) => state.accounts,
  (accounts) => new Map(accounts.map((a) => [a.id, a.email])),
);

// Threaded and categorized inbox.
//
// This lives outside React on purpose: the list, tabs, shortcuts and detail view
// all need it, and a useMemo in each one would redo the work once per component
// for every email change.
export const selectThreadedEmails = createSelector(
  [
    (state: AppState) => state.emails,
    (state: AppState) => state.currentAccountId,
    selectUserEmailByAccount,
    (state: AppState) => state.snoozedThreadIds,
    (state: AppState) => state.recentlyRepliedThreadIds,
  ],
  (emails, currentAccountId, userEmailByAccount, snoozedThreadIds, recentlyRepliedThreadIds) => {
    const currentUserEmail = currentAccountId
      ? userEmailByAccount.get(currentAccountId)
      : undefined;

    // Filter emails by current account (if set) AND by INBOX label
    // Include emails without labelIds for backwards compatibility (older synced emails)
    // Exclude emails that explicitly have labelIds but don't include INBOX (archived/sent-only)
    const isInboxEmail = (e: DashboardEmail) => {
      if (!e.labelIds) return true; // No labels = legacy inbox email
      return e.labelIds.includes("INBOX");
    };

    const accountEmails = currentAccountId
      ? emails.filter(
          (e) =>
            e.accountId === currentAccountId && (isInboxEmail(e) || e.labelIds?.includes("SENT")),
        )
      : emails.filter((e) => isInboxEmail(e) || e.labelIds?.includes("SENT"));

    // Group into threads first, passing current user email for sent detection
    // Then filter out sent-only threads — threads where no email has the INBOX label.
    // Sent emails within inbox threads are kept (for conversation context), but threads
    // consisting solely of sent emails belong in the Sent view, not the inbox.
    const allThreads = groupByThread(accountEmails, currentUserEmail, userEmailByAccount).filter(
      (t) => t.emails.some((e) => !e.labelIds || e.labelIds.includes("INBOX")),
    );

    // Separate snoozed threads from active threads
    const activeThreads = allThreads.filter((t) => !snoozedThreadIds.has(t.threadId));
    const snoozed = allThreads.filter((t) => snoozedThreadIds.has(t.threadId));

    // Check if a thread is within the reply grace period — if so, treat userReplied
    // as false for categorization so the thread doesn't immediately jump to "skipped".
    const now = Date.now();
    const isInGracePeriod = (threadId: string): boolean => {
      const repliedAt = recentlyRepliedThreadIds.get(threadId);
      if (repliedAt === undefined) return false;
      return now - repliedAt < REPLY_GRACE_PERIOD_MS;
    };

    // For categorization, override userReplied for threads in the grace period
    const effectiveUserReplied = (t: EmailThread): boolean =>
      t.userReplied && !isInGracePeriod(t.threadId);

    // Categorize active threads (not snoozed)
    // Threads where the user already replied (or sent) go straight to "skipped" —
    // they stay there until a new received email arrives or archive-ready re-analysis runs.
    // Exception: threads within the reply grace period keep their current position.
    const needsReply = activeThreads.filter(
      (t) => t.analysis?.needsReply && t.draft?.status !== "created" && !effectiveUserReplied(t),
    );
    const done = activeThreads.filter(
      (t) => t.analysis?.needsReply && t.draft?.status === "created" && !effectiveUserReplied(t),
    );
    const skipped = activeThreads.filter(
      (t) => (t.analysis && !t.analysis.needsReply) || effectiveUserReplied(t),
    );
    const unanalyzed = activeThreads.filter((t) => !t.analysis && !effectiveUserReplied(t));

    // Only explicit classifications enter People / Automated. Missing analysis
    // stays recoverable and visible without being mislabeled as a person.
    const peopleThreads = activeThreads.filter(
      (t) => senderBucket(t.analysis?.senderType) === "people",
    );
    const automatedThreads = activeThreads.filter(
      (t) => senderBucket(t.analysis?.senderType) === "automated",
    );
    const uncategorizedThreads = activeThreads.filter(
      (t) => senderBucket(t.analysis?.senderType) === "uncategorized",
    );

    // Ordered threads: unanalyzed → needs reply → done → skipped.
    // Within needsReply, preserve the chronological order produced by groupByThread.
    const threads = [...unanalyzed, ...needsReply, ...done, ...skipped];

    return {
      threads,
      chronologicalThreads: activeThreads, // sorted by latestReceivedDate desc (from groupByThread)
      peopleThreads,
      automatedThreads,
      uncategorizedThreads,
      needsReply,
      done,
      skipped,
      skippedCount: skipped.length,
      unanalyzed,
      snoozed,
      snoozedCount: snoozed.length,
    };
  },
);

/** Every thread in the inbox or snoozed from it, whichever account is on screen. */
export const selectEveryThread = createSelector(
  [(state: AppState) => selectThreadedEmails({ ...state, currentAccountId: null })],
  ({ chronologicalThreads, snoozed }) => [...chronologicalThreads, ...snoozed],
);

export function useThreadedEmails() {
  return useAppStore(selectThreadedEmails);
}

// Local wrapper around the shared threadMatchesSplit util so the rest of
// this file can keep passing EmailThread objects around without exposing
// split-conditions to that type. Preserves our fork's assignment-override
// behavior: a manually-assigned split wins over the rule-based match.
function threadMatchesSplit(
  thread: EmailThread,
  split: InboxSplit,
  assignedSplitId?: string,
): boolean {
  if (assignedSplitId === split.id) return true;
  return threadMatchesSplitShared(thread.latestEmail, split);
}

// The list in the old look, and Sent and Snoozed in both.
// Applies the current split filter on top of selectThreadedEmails results
const selectClassicThreads = createSelector(
  [
    selectThreadedEmails,
    (state: AppState) => state.splits,
    (state: AppState) => state.currentAccountId,
    selectUserEmailByAccount,
    (state: AppState) => state.currentSplitId,
    (state: AppState) => state.automatedFilter,
    (state: AppState) => state.snoozedThreads,
    (state: AppState) => state.recentlyUnsnoozedThreadIds,
    (state: AppState) => state.unsnoozedReturnTimes,
    (state: AppState) => state.sentEmails,
    (state: AppState) => state.splitAssignments,
  ],
  (
    baseResult,
    allSplits,
    currentAccountId,
    userEmailByAccount,
    currentSplitId,
    automatedFilter,
    snoozedThreads,
    recentlyUnsnoozedThreadIds,
    unsnoozedReturnTimes,
    sentEmails,
    splitAssignments,
  ) => {
    // Filter splits for current account; ones that cover every account belong to
    // the new look. In unified mode (null) we consider
    // every account's splits — threadMatchesSplit enforces the per-account
    // scope so an exclusive split from one account won't hide threads from
    // another.
    const splits =
      currentAccountId === null
        ? allSplits.filter((s) => s.accountId !== ALL_ACCOUNTS)
        : allSplits.filter((s) => s.accountId === currentAccountId);
    const getAssignedSplitId = (thread: EmailThread): string | undefined =>
      splitAssignments.get(thread.threadId);

    // Helper to filter out threads matching exclusive splits (unless recently unsnoozed)
    const exclusiveSplits = splits.filter((s) => s.exclusive);
    const excludeExclusive = (threads: EmailThread[]) => {
      if (exclusiveSplits.length === 0) return threads;
      return threads.filter(
        (t) =>
          recentlyUnsnoozedThreadIds.has(t.threadId) ||
          !exclusiveSplits.some((s) => threadMatchesSplit(t, s, getAssignedSplitId(t))),
      );
    };

    // Handle snoozed virtual split — show snoozed threads as the main list
    if (currentSplitId === "__snoozed__") {
      // Sort by earliest unsnooze first. For equal unsnooze times, show
      // most recently active threads first.
      const sortedSnoozed = [...baseResult.snoozed].sort((a, b) => {
        const aUntil = snoozedThreads.get(a.threadId)?.snoozeUntil;
        const bUntil = snoozedThreads.get(b.threadId)?.snoozeUntil;
        if (aUntil !== undefined && bUntil !== undefined) {
          if (aUntil !== bUntil) return aUntil - bUntil;
          return b.latestReceivedDate - a.latestReceivedDate;
        }
        if (aUntil !== undefined) return -1;
        if (bUntil !== undefined) return 1;
        return b.latestReceivedDate - a.latestReceivedDate;
      });

      return {
        threads: sortedSnoozed,
        peopleThreads: [],
        automatedThreads: [],
        uncategorizedThreads: [],
        needsReply: [],
        done: [],
        skipped: [],
        skippedCount: 0,
        unanalyzed: [],
        snoozed: [],
        snoozedCount: 0,
      };
    }

    // Handle sent virtual split — show sent emails grouped by thread
    if (currentSplitId === "__sent__") {
      const currentUserEmail = currentAccountId
        ? userEmailByAccount.get(currentAccountId)
        : undefined;
      const sentAccountEmails = currentAccountId
        ? sentEmails.filter((e) => e.accountId === currentAccountId)
        : sentEmails;
      const sentThreads = groupByThread(
        sentAccountEmails,
        currentUserEmail,
        userEmailByAccount,
      ).sort(
        (a, b) => new Date(b.latestEmail.date).getTime() - new Date(a.latestEmail.date).getTime(),
      );

      return {
        threads: sentThreads,
        peopleThreads: [],
        automatedThreads: [],
        uncategorizedThreads: [],
        needsReply: [],
        done: [],
        skipped: [],
        skippedCount: 0,
        unanalyzed: [],
        snoozed: baseResult.snoozed,
        snoozedCount: baseResult.snoozedCount,
      };
    }

    // "People" tab: real humans only, flat chronological (newest first)
    if (currentSplitId === "__people__") {
      let threads = excludeExclusive(baseResult.peopleThreads);

      // Re-sort with unsnoozed return times overriding the received date
      if (unsnoozedReturnTimes.size > 0) {
        threads = [...threads].sort((a, b) => {
          const aTime = unsnoozedReturnTimes.get(a.threadId) ?? a.latestReceivedDate;
          const bTime = unsnoozedReturnTimes.get(b.threadId) ?? b.latestReceivedDate;
          return bTime - aTime;
        });
      }

      return {
        threads,
        peopleThreads: threads,
        automatedThreads: [],
        uncategorizedThreads: [],
        needsReply: threads.filter((t) => t.analysis?.needsReply && t.draft?.status !== "created"),
        done: threads.filter((t) => t.analysis?.needsReply && t.draft?.status === "created"),
        skipped: [],
        skippedCount: 0,
        unanalyzed: threads.filter((t) => !t.analysis),
        snoozed: baseResult.snoozed,
        snoozedCount: baseResult.snoozedCount,
      };
    }

    // Analysis failures and incomplete model output remain visible here and
    // are retried by the prefetcher; they never leak into People.
    if (currentSplitId === "__uncategorized__") {
      const threads = baseResult.uncategorizedThreads;
      return {
        threads,
        peopleThreads: [],
        automatedThreads: [],
        uncategorizedThreads: threads,
        needsReply: [],
        done: [],
        skipped: [],
        skippedCount: 0,
        unanalyzed: threads,
        snoozed: baseResult.snoozed,
        snoozedCount: baseResult.snoozedCount,
      };
    }

    const applyArchiveKeepState = (threads: EmailThread[]) => {
      const keepByDefaultSet = new Set<AutomatedCategory>(KEEP_BY_DEFAULT_CATEGORIES);
      return threads.map((thread) => {
        const categoryKept = thread.analysis?.automatedCategory
          ? keepByDefaultSet.has(thread.analysis.automatedCategory)
          : true; // Provisional automation is never bulk-archived by default.
        const kept = thread.archiveKeepOverride ?? categoryKept;
        return kept !== (thread.archiveKept ?? false) ? { ...thread, archiveKept: kept } : thread;
      });
    };

    // "Automated" tab: exactly one of All, a semantic category, or a custom rule.
    if (currentSplitId === "__automated__") {
      let threads: EmailThread[];
      if (automatedFilter.kind === "split") {
        const split = splits.find((candidate) => candidate.id === automatedFilter.splitId);
        threads = split
          ? baseResult.automatedThreads.filter((thread) =>
              threadMatchesSplit(thread, split, getAssignedSplitId(thread)),
            )
          : [];
      } else {
        threads = excludeExclusive(baseResult.automatedThreads);
        if (automatedFilter.kind === "category") {
          threads = threads.filter(
            (thread) => thread.analysis?.automatedCategory === automatedFilter.category,
          );
        }
      }
      threads = applyArchiveKeepState(threads);

      return {
        threads,
        peopleThreads: [],
        automatedThreads: threads,
        uncategorizedThreads: [],
        needsReply: [],
        done: [],
        skipped: [],
        skippedCount: 0,
        unanalyzed: [],
        snoozed: baseResult.snoozed,
        snoozedCount: baseResult.snoozedCount,
      };
    }

    // Fallback — return all threads chronologically
    return {
      ...baseResult,
      peopleThreads: baseResult.peopleThreads,
      automatedThreads: baseResult.automatedThreads,
    };
  },
);

/** The new look's inbox: who needs you, what's worth knowing, and the rest. */
export const selectInbox = createSelector(
  [
    selectThreadedEmails,
    (state: AppState) => state.splits,
    (state: AppState) => state.currentAccountId,
    (state: AppState) => state.currentSplitId,
    (state: AppState) => state.splitAssignments,
    (state: AppState) => state.unsnoozedReturnTimes,
    (state: AppState) => state.openMailGroup,
    // Changes at midnight, when "due tomorrow" becomes "due today"
    () => new Date().toDateString(),
  ],
  (base, splits, accountId, tabId, assignments, returnedFromSnooze, openGroup) =>
    buildInbox({
      threads: base.chronologicalThreads,
      splits: splits.filter(
        (split) =>
          accountId === null || split.accountId === ALL_ACCOUNTS || split.accountId === accountId,
      ),
      tabId,
      assignments,
      returnedFromSnooze,
      openGroup,
      now: new Date(),
    }),
);

/** Sent and Snoozed are plain lists that both looks share. */
export function isPlainList(splitId: string | null): boolean {
  return splitId === "__sent__" || splitId === "__snoozed__";
}

const selectNewLookThreads = createSelector([selectInbox, selectThreadedEmails], (inbox, base) => ({
  ...base,
  threads: inbox.visible,
}));

/** The threads on screen, in order, for whichever look is on. */
export function selectSplitFilteredThreads(state: AppState) {
  return state.inboxDesign === "new" && !isPlainList(state.currentSplitId)
    ? selectNewLookThreads(state)
    : selectClassicThreads(state);
}

/**
 * Whether the user is reading an email ("full") or looking at the list
 * ("split"). The new look shows both at once, so there it follows from whether
 * an email is open.
 */
export function selectViewMode(state: AppState): AppState["viewMode"] {
  if (state.inboxDesign !== "new") return state.viewMode;
  return state.selectedThreadId || state.composeState?.isOpen ? "full" : "split";
}

/**
 * The threads to step through once the open one is dealt with. While someone is
 * waiting, that is the next person waiting, not the next piece of mail.
 */
export function selectAdvanceThreads(state: AppState): EmailThread[] {
  if (state.inboxDesign === "new") {
    const { needsYou } = selectInbox(state);
    if (needsYou.some((thread) => thread.threadId === state.selectedThreadId)) return needsYou;
  }
  return selectSplitFilteredThreads(state).threads;
}

/** The open thread, wherever it is listed. */
export function selectOpenThread(state: AppState): EmailThread | undefined {
  const { chronologicalThreads, snoozed } = selectThreadedEmails(state);
  const isOpen = (thread: EmailThread) => thread.threadId === state.selectedThreadId;
  return chronologicalThreads.find(isOpen) ?? snoozed.find(isOpen);
}

export function useSplitFilteredThreads() {
  return useAppStore(selectSplitFilteredThreads);
}

// Legacy selector for backwards compatibility
export function useFilteredEmails() {
  const emails = useAppStore((state) => state.emails);
  const showSkipped = useAppStore((state) => state.showSkipped);

  // Sort by date (most recent first)
  const sortedEmails = [...emails].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

  // Separate emails by category
  const needsReply = sortedEmails.filter(
    (e) => e.analysis?.needsReply && e.draft?.status !== "created",
  );
  const done = sortedEmails.filter((e) => e.analysis?.needsReply && e.draft?.status === "created");
  const skipped = sortedEmails.filter((e) => e.analysis && !e.analysis.needsReply);
  const unanalyzed = sortedEmails.filter((e) => !e.analysis);

  return {
    needsReply,
    done,
    skipped: showSkipped ? skipped : [],
    skippedCount: skipped.length,
    unanalyzed,
  };
}
