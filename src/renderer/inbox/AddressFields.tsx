import { useRef, type RefObject } from "react";
import { AddressInput } from "../components/AddressInput";
import { CrossAccountFromSelector } from "../components/CrossAccountFromSelector";
import { FromSelector } from "../components/FromSelector";
import type { useComposeForm } from "../hooks/useComposeForm";
import { useAppStore } from "../store";

type Form = ReturnType<typeof useComposeForm>;

/** Who an email goes to and comes from, one line each. */
export function AddressFields({
  form,
  names,
  accountId,
  accountEmail,
  onAccountChange,
  onEdit,
  showsAll,
  onShowAll,
  startsInTo = false,
  onTabFromLast,
}: {
  form: Form;
  names: Map<string, string>;
  accountId: string;
  accountEmail: string;
  /** Lets From pick another account too. A reply has to stay in its own. */
  onAccountChange?: (accountId: string) => void;
  /** Runs when the user changes who it goes to. */
  onEdit?: () => void;
  showsAll: boolean;
  onShowAll: () => void;
  startsInTo?: boolean;
  onTabFromLast?: () => void;
}) {
  // With every account in one list, it isn't obvious which one this leaves from
  const isUnified = useAppStore((s) => s.currentAccountId === null);
  const canSwitch = useAppStore((s) => s.accounts.length > 1) && onAccountChange !== undefined;
  const ccRef = useRef<HTMLInputElement>(null);
  const bccRef = useRef<HTMLInputElement>(null);

  const field = (
    id: "to" | "cc" | "bcc",
    label: string,
    value: string[],
    onChange: (value: string[]) => void,
    next?: RefObject<HTMLInputElement>,
    ref?: RefObject<HTMLInputElement>,
  ) => (
    <AddressInput
      fieldId={id}
      label={label}
      value={value}
      onChange={(addresses) => {
        onChange(addresses);
        onEdit?.();
      }}
      inputRef={ref}
      autoFocus={id === "to" && startsInTo}
      picksFirst
      nameMap={names}
      onTab={next ? () => next.current?.focus() : onTabFromLast}
      onSuggestionSelected={form.handleSuggestionSelected}
      onChipDrop={(address, from) => {
        form.handleRecipientDrop(id, address, from);
        onEdit?.();
      }}
      onChipDragStart={form.handleRecipientDragStart}
    />
  );
  const showsCc = showsAll || form.cc.length > 0;
  const showsBcc = showsAll || form.bcc.length > 0;
  const afterCc = showsBcc ? bccRef : undefined;

  return (
    <div className="inbox-fields">
      {field("to", "To", form.to, form.setTo, showsCc ? ccRef : afterCc)}
      {!showsAll && (
        <button
          className="inbox-more-fields"
          onClick={onShowAll}
          data-testid="compose-cc-bcc-toggle"
        >
          Cc
        </button>
      )}
      {showsCc && field("cc", "Cc", form.cc, form.setCc, afterCc, ccRef)}
      {showsBcc && field("bcc", "Bcc", form.bcc, form.setBcc, undefined, bccRef)}
      {canSwitch && (
        <CrossAccountFromSelector
          accountId={accountId}
          selected={form.from}
          onChange={(nextAccountId, alias) => {
            if (nextAccountId !== accountId) onAccountChange(nextAccountId);
            form.setFrom(alias);
          }}
        />
      )}
      {!canSwitch && showsAll && (
        <FromSelector
          aliases={form.sendAsAliases}
          selected={form.from}
          onChange={form.setFrom}
          fallbackDisplayName={form.accountDisplayName}
          accountEmail={accountEmail}
          alwaysShow={isUnified}
        />
      )}
      {showsAll && form.availableSignatures.length > 0 && (
        <div className="exo-address-line">
          <label htmlFor="signature">Signature</label>
          <select
            id="signature"
            value={form.activeSignatureId ?? ""}
            onChange={(e) => form.setActiveSignatureId(e.target.value || null)}
          >
            <option value="">None</option>
            {form.availableSignatures.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
