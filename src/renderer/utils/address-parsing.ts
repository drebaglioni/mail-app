/**
 * Re-export shared address parsing utilities.
 * The canonical implementation lives in src/shared/utils/address-parsing.ts
 * so both renderer and main process can use the same code.
 */
import { splitAddressList } from "../../shared/utils/address-parsing";
import type { DashboardEmail } from "../../shared/types";

export { splitAddressList };

/**
 * Extract first name from a display name.
 * Handles "LastName, FirstName" format (common in corporate directories).
 * Returns the string as-is if it looks like a bare email address.
 */
export function extractFirstName(name: string): string {
  if (name.includes("@")) return name;
  // "LastName, FirstName ..." → take the first word after the comma
  const commaIdx = name.indexOf(",");
  if (commaIdx !== -1) {
    const afterComma = name.substring(commaIdx + 1).trim();
    if (afterComma) return afterComma.split(/\s+/)[0];
  }
  return name.replace(/,+$/, "").split(/\s+/)[0];
}

/** Build a map of email address → display name from all headers in a thread */
export function buildNameMap(threadEmails: DashboardEmail[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of threadEmails) {
    // Extract from all address headers (from, to, cc, bcc)
    for (const header of [e.from, e.to, e.cc || "", e.bcc || ""]) {
      for (const part of splitAddressList(header)) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const nameMatch = trimmed.match(/^([^<]+)<([^>]+)>/);
        if (nameMatch) {
          const name = nameMatch[1].trim().replace(/"/g, "");
          const addr = nameMatch[2].trim().toLowerCase();
          if (name && !map.has(addr)) map.set(addr, name);
        }
      }
    }
  }
  return map;
}

export function parseRecipientFirstNames(
  header: string,
  currentUserEmail?: string,
  nameMap?: Map<string, string>,
): string[] {
  if (!header) return [];
  return splitAddressList(header).map((r) => {
    const nameMatch = r.match(/^([^<]+)</);
    const emailMatch = r.match(/<([^>]+)>/)?.[1] || r.trim();
    if (currentUserEmail && emailMatch.toLowerCase() === currentUserEmail.toLowerCase())
      return "Me";
    if (nameMatch) {
      const extracted = extractFirstName(nameMatch[1].trim().replace(/"/g, ""));
      if (!extracted.includes("@")) return extracted;
      // Name part is actually an email address — fall through to nameMap lookup
    }
    if (nameMap) {
      const resolved = nameMap.get(emailMatch.toLowerCase());
      if (resolved) return extractFirstName(resolved);
    }
    return emailMatch;
  });
}

/** Join names with commas and & for the last one, with overflow */
export function joinNames(names: string[], maxVisible = 6): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  if (names.length <= maxVisible)
    return names.slice(0, -1).join(", ") + ` & ${names[names.length - 1]}`;
  const remaining = names.length - maxVisible;
  return (
    names.slice(0, maxVisible).join(", ") +
    ` & ${remaining} ${remaining === 1 ? "other" : "others"}`
  );
}
