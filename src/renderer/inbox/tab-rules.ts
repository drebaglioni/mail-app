import { ALL_ACCOUNTS, type InboxSplit, type SplitCondition } from "../../shared/types";

export type TabRules = { name: string; conditions: SplitCondition[] };

/** Tabs most people want, offered with one click and no AI. */
export const SUGGESTED_TABS: TabRules[] = [
  { name: "Receipts", conditions: [{ type: "category", value: "receipts\norders" }] },
  { name: "Travel", conditions: [{ type: "category", value: "travel" }] },
  { name: "Newsletters", conditions: [{ type: "category", value: "newsletters" }] },
  {
    name: "Shipping",
    conditions: [
      { type: "from", value: "ups.com, fedex.com, usps.com, dhl.com" },
      { type: "subject", value: "shipped\nout for delivery\ndelivered\ntracking number" },
    ],
  },
];

const FILLER = new Set(
  "a about all and any anything are email emails everything for from get has have i in inbox is it mail me messages my new of on or our please put related stuff tab that the them things this to want what with".split(
    " ",
  ),
);

/** Rules made of the description's own words, for when the AI can't be reached. */
export function rulesFromWords(description: string): TabRules | null {
  const words = (description.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.@-]*/gu) ?? []).filter(
    (word) => word.length > 2 && !FILLER.has(word),
  );
  const unique = [...new Set(words)];
  if (unique.length === 0) return null;
  const [first] = unique;
  return {
    name: first[0].toUpperCase() + first.slice(1),
    conditions: [
      { type: "from", value: unique.join(", ") },
      { type: "subject", value: unique.join("\n") },
    ],
  };
}

export function toTab({ name, conditions }: TabRules, order: number): Omit<InboxSplit, "id"> {
  return {
    accountId: ALL_ACCOUNTS,
    name,
    conditions,
    conditionLogic: "or",
    order,
    exclusive: true,
  };
}

/** The rules as sentences, so the user can judge them before saying yes. */
export function describeRules(conditions: SplitCondition[]): string[] {
  return conditions.map(describeRule);
}

/** The same rules in one line, for a list of tabs. */
export function summarizeRules({
  conditions,
  conditionLogic,
}: Pick<InboxSplit, "conditions" | "conditionLogic">): string {
  const [first, ...others] = describeRules(conditions);
  return [first, ...others.map(lowerFirst)].join(`, ${conditionLogic} `);
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function describeRule({ type, value, negate }: SplitCondition): string {
  const parts = value.split(/[,\n]/).flatMap((part) => part.trim() || []);
  switch (type) {
    case "from":
      return `${negate ? "Not from" : "From"} ${parts.join(", ")}`;
    case "to":
      return `${negate ? "Not to" : "To"} ${parts.join(", ")}`;
    case "subject":
      return `Subject ${negate ? "doesn’t mention" : "mentions"} ${parts.map((part) => `“${part}”`).join(", ")}`;
    case "category":
      return `${negate ? "Nothing" : "Anything"} Exo sorts as ${parts.join(" or ")}`;
    case "label":
      return `${negate ? "Not labeled" : "Labeled"} ${parts.join(", ")}`;
    case "has_attachment":
      return `${negate ? "No attachment" : "Has an attachment"} like ${parts.join(", ")}`;
  }
}
