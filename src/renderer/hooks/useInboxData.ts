import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import type { SnoozedEmail } from "../../shared/types";
import { useAppStore } from "../store";

/**
 * Loads and keeps up to date what the inbox needs besides the emails: which
 * threads are snoozed, which are ready to archive, and which were just replied
 * to. Used by the inbox list of whichever look is on.
 */
export function useInboxData(): void {
  const _liveAccountId = useAppStore((s) => s.currentAccountId);
  const currentAccountId = useDeferredValue(_liveAccountId);
  const accounts = useAppStore((s) => s.accounts);
  const { setSnoozedThreads, setArchiveReadyThreads } = useAppStore.getState();

  // In unified ("All Inboxes") mode we fan out per-account loaders + listeners.
  // The list of account IDs to load is recomputed each render but its identity
  // is stable enough — useEffects below depend on accountIdsKey (a join), not
  // the array itself, to avoid re-firing on every render.
  const isUnifiedView = currentAccountId === null;
  const targetAccountIds = useMemo(
    () => (isUnifiedView ? accounts.map((a) => a.id) : currentAccountId ? [currentAccountId] : []),
    [isUnifiedView, accounts, currentAccountId],
  );
  // Sort before joining so the key doesn't churn just because accounts were
  // reordered (e.g. primary flag toggled, new account inserted).
  const accountIdsKey = [...targetAccountIds].sort().join(",");

  // Load snoozed emails on mount / account switch. Fans out across accounts
  // in unified mode. Also processes any snoozes that expired while the app
  // was closed.
  useEffect(() => {
    if (targetAccountIds.length === 0) return;
    let cancelled = false;
    (async () => {
      const responses = await Promise.all(
        targetAccountIds.map((aid) =>
          window.api.snooze
            .list(aid)
            .then((r: { success: boolean; data?: SnoozedEmail[]; expired?: SnoozedEmail[] }) => r)
            .catch(() => ({ success: false }) as { success: boolean }),
        ),
      );
      if (cancelled) return;
      const merged: SnoozedEmail[] = [];
      const expired: SnoozedEmail[] = [];
      for (const response of responses) {
        const r = response as {
          success: boolean;
          data?: SnoozedEmail[];
          expired?: SnoozedEmail[];
        };
        if (r.success && r.data) merged.push(...r.data);
        if (r.expired) expired.push(...r.expired);
      }
      setSnoozedThreads(merged);
      if (expired.length > 0) {
        const store = useAppStore.getState();
        for (const email of expired) {
          store.handleThreadUnsnoozed(email.threadId, email.snoozeUntil);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountIdsKey, setSnoozedThreads]);

  // Listen for snooze events from main process. In single-account mode we
  // accept only the active account; in unified mode we accept any account
  // present in the current view (targetAccountIds). Uses refs so we don't
  // re-register listeners on every account switch. Ref is updated in a
  // useEffect (not during render) so concurrent renders + StrictMode don't
  // leave the ref pointing at a discarded set.
  //
  // Idempotency note: window.api.snooze.on{Unsnoozed,Snoozed,ManuallyUnsnoozed}
  // are ipcRenderer.on-style additive registrations. The [] deps array means
  // this effect runs once per mount, and the cleanup calls removeAllListeners
  // before re-mount — so we never accumulate duplicates in normal use.
  const targetAccountIdsRef = useRef<Set<string>>(new Set(targetAccountIds));
  useEffect(() => {
    targetAccountIdsRef.current = new Set(targetAccountIds);
  }, [accountIdsKey, targetAccountIds]);
  const acceptAccount = (aid: string) => targetAccountIdsRef.current.has(aid);

  useEffect(() => {
    window.api.snooze.onUnsnoozed((data: { emails: SnoozedEmail[] }) => {
      for (const email of data.emails) {
        if (acceptAccount(email.accountId)) {
          useAppStore.getState().handleThreadUnsnoozed(email.threadId, email.snoozeUntil);
        }
      }
    });
    window.api.snooze.onSnoozed((data: { snoozedEmail: SnoozedEmail }) => {
      if (acceptAccount(data.snoozedEmail.accountId)) {
        useAppStore.getState().addSnoozedThread(data.snoozedEmail);
      }
    });
    window.api.snooze.onManuallyUnsnoozed(
      (data: { threadId: string; accountId: string; snoozeUntil: number }) => {
        if (acceptAccount(data.accountId)) {
          useAppStore.getState().handleThreadUnsnoozed(data.threadId, data.snoozeUntil);
        }
      },
    );
    return () => {
      window.api.snooze.removeAllListeners();
    };
  }, []);

  // Load archive-ready threads on mount / account switch. Fans out across
  // accounts in unified mode.
  useEffect(() => {
    if (targetAccountIds.length === 0) return;
    let cancelled = false;
    (async () => {
      const responses = await Promise.all(
        targetAccountIds.map((aid) =>
          window.api.archiveReady
            .getThreads(aid)
            .then(
              (r: { success: boolean; data?: Array<{ threadId: string; reason: string }> }) => r,
            )
            .catch(
              () =>
                ({ success: false }) as {
                  success: boolean;
                  data?: Array<{ threadId: string; reason: string }>;
                },
            ),
        ),
      );
      if (cancelled) return;
      const merged: Array<{ threadId: string; reason: string }> = [];
      for (const r of responses) {
        if (r.success && r.data) merged.push(...r.data);
      }
      setArchiveReadyThreads(merged);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountIdsKey, setArchiveReadyThreads]);

  // Listen for new archive-ready results from background prefetch
  useEffect(() => {
    window.api.archiveReady.onResult(
      (data: { threadId: string; accountId: string; isReady: boolean; reason: string }) => {
        if (!acceptAccount(data.accountId)) return;
        if (data.isReady) {
          // Add single thread to the set
          useAppStore.setState((state) => {
            const newIds = new Set(state.archiveReadyThreadIds);
            newIds.add(data.threadId);
            const newReasons = new Map(state.archiveReadyReasons);
            newReasons.set(data.threadId, data.reason);
            return { archiveReadyThreadIds: newIds, archiveReadyReasons: newReasons };
          });
        } else {
          // Remove thread from archive-ready (new activity invalidated it)
          useAppStore.setState((state) => {
            if (!state.archiveReadyThreadIds.has(data.threadId)) return state;
            const newIds = new Set(state.archiveReadyThreadIds);
            newIds.delete(data.threadId);
            const newReasons = new Map(state.archiveReadyReasons);
            newReasons.delete(data.threadId);
            return { archiveReadyThreadIds: newIds, archiveReadyReasons: newReasons };
          });
        }
      },
    );

    return () => {
      window.api.archiveReady.removeAllListeners();
    };
  }, []);

  // Expire recently-replied grace periods.
  // When a thread is added to recentlyRepliedThreadIds, schedule its removal
  // after 3 minutes so the thread naturally moves to its correct category.
  const recentlyRepliedThreadIds = useAppStore((s) => s.recentlyRepliedThreadIds);
  useEffect(() => {
    if (recentlyRepliedThreadIds.size === 0) return;

    const timers: ReturnType<typeof setTimeout>[] = [];
    const now = Date.now();
    const GRACE_MS = 3 * 60 * 1000;
    // Read the action via getState() for consistency with the rest of this
    // component (every other store action above is obtained the same way).
    const removeRecentlyRepliedThread = useAppStore.getState().removeRecentlyRepliedThread;

    for (const [threadId, repliedAt] of recentlyRepliedThreadIds) {
      const remaining = Math.max(0, GRACE_MS - (now - repliedAt));
      timers.push(setTimeout(() => removeRecentlyRepliedThread(threadId), remaining));
    }

    return () => {
      for (const t of timers) clearTimeout(t);
    };
  }, [recentlyRepliedThreadIds]);
}
