import type { ReactNode } from "react";
import { getSchedulePresets } from "../components/ScheduleSendButton";
import type { Signature } from "../../shared/types";
import { WordMenu } from "./Menu";
import { TimeChoices } from "./TimeChoices";

function LaterMenu({
  isDisabled,
  onSchedule,
}: {
  isDisabled: boolean;
  onSchedule: (scheduledAt: number) => void;
}) {
  return (
    <WordMenu word="Later" label="Send later" isDisabled={isDisabled}>
      <TimeChoices
        verb="Send"
        times={getSchedulePresets().map(({ label, description, timestamp }) => ({
          label,
          when: description,
          at: timestamp,
        }))}
        onChoose={onSchedule}
      />
    </WordMenu>
  );
}

/** What to do with the text being written. Pinned under it, so it never scrolls away. */
export function SendRow({
  label = "Send",
  error,
  onSend,
  onScheduleSend,
  onPickFiles,
  isSending,
  isScheduling,
  canSend,
  canSchedule = true,
  activeSignatureId,
  onSignatureChange,
  availableSignatures,
  children,
}: {
  label?: string;
  error: string | null;
  onSend: () => void;
  onScheduleSend: (scheduledAt: number) => void;
  onPickFiles: () => void;
  isSending: boolean;
  isScheduling: boolean;
  canSend: boolean;
  canSchedule?: boolean;
  activeSignatureId: string | null;
  onSignatureChange: (id: string | null) => void;
  availableSignatures: Signature[];
  /** Goes on the far side of the row. */
  children?: ReactNode;
}) {
  const isDisabled = isSending || isScheduling || !canSend;
  return (
    <footer className="inbox-send">
      {error && <p role="alert">{error}</p>}
      <button
        className="inbox-primary"
        onClick={onSend}
        disabled={isDisabled}
        data-testid="inline-compose-send"
      >
        {isSending ? "Sending…" : label} <kbd>⌘↵</kbd>
      </button>
      {canSchedule && <LaterMenu isDisabled={isDisabled} onSchedule={onScheduleSend} />}
      <button onClick={onPickFiles}>Attach</button>
      {availableSignatures.length > 0 && (
        <select
          value={activeSignatureId ?? ""}
          onChange={(e) => onSignatureChange(e.target.value || null)}
          aria-label="Signature"
        >
          <option value="">No signature</option>
          {availableSignatures.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
      {children}
    </footer>
  );
}
