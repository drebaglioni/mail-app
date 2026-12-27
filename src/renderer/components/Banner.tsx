import type { ReactNode } from "react";
import { useAppStore } from "../store";

/** A line across the top of the window about something that has stopped working. */
export function Banner({
  children,
  action,
  onDismiss,
}: {
  children: ReactNode;
  action: { label: string; run: () => void; isDisabled?: boolean };
  onDismiss?: () => void;
}) {
  const isNewLook = useAppStore((s) => s.inboxDesign === "new");
  const actionButton = (
    <button
      onClick={action.run}
      disabled={action.isDisabled}
      className={
        isNewLook
          ? undefined
          : "px-3 py-1 text-sm font-medium text-amber-800 dark:text-amber-200 bg-amber-200 dark:bg-amber-800 hover:bg-amber-300 dark:hover:bg-amber-700 rounded transition-colors disabled:opacity-50"
      }
    >
      {action.label}
    </button>
  );

  if (isNewLook) {
    return (
      <div className="inbox-banner" role="status">
        <p>{children}</p>
        {actionButton}
        {onDismiss && <button onClick={onDismiss}>Dismiss</button>}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="flex items-center justify-between px-4 py-2 bg-amber-50 dark:bg-amber-900/30 border-b border-amber-200 dark:border-amber-800 text-sm"
    >
      <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
        <svg
          className="w-4 h-4 flex-shrink-0"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z"
          />
        </svg>
        <span>{children}</span>
      </div>
      <div className="flex items-center gap-2">
        {actionButton}
        {onDismiss && (
          <button
            onClick={onDismiss}
            className="p-1 text-amber-600 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-200 transition-colors"
            title="Dismiss"
            aria-label="Dismiss"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
