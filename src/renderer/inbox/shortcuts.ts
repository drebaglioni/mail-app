/** Every key that does something, in the words its button uses. */
export function shortcutGroups(bindings: "superhuman" | "gmail") {
  const isGmail = bindings === "gmail";
  const onlyGmail = (key: string, description: string) => (isGmail ? [{ key, description }] : []);

  return [
    {
      title: "Email",
      keys: [
        { key: isGmail ? "E or Y" : "E", description: "Archive" },
        { key: "H", description: "Snooze" },
        { key: "V", description: "Move" },
        { key: "I", description: "Needs reply, or not" },
        { key: "S", description: "Star" },
        { key: "U", description: "Mark unread" },
        ...onlyGmail("⇧I", "Mark read"),
        { key: "#", description: "Delete" },
        ...onlyGmail("Z", "Undo"),
      ],
    },
    {
      title: "Write",
      keys: [
        { key: "C", description: "New" },
        { key: isGmail ? "R or A" : "R", description: "Reply all" },
        { key: "⇧R", description: "Reply to sender" },
        { key: "F", description: "Forward" },
        { key: isGmail ? "O or ↵" : "↵", description: "Edit reply" },
        { key: "⌘⇧E", description: "Rewrite" },
        { key: "⌘↵", description: "Send" },
      ],
    },
    {
      title: "Go to",
      keys: [
        { key: "J or ↓", description: "Next" },
        { key: "K or ↑", description: "Previous" },
        ...onlyGmail("N", "Next message"),
        ...onlyGmail("P", "Previous message"),
        { key: "G G", description: "First" },
        { key: "⇧G", description: "Last" },
        { key: "Tab", description: "Next tab" },
        { key: "⇧Tab", description: "Previous tab" },
        { key: "G I", description: "Inbox" },
        ...onlyGmail("G T", "Sent"),
        ...onlyGmail("G S", "Snoozed"),
        { key: "⌘,", description: "Settings" },
        { key: "Esc", description: "Back" },
      ],
    },
    {
      title: "Select",
      keys: [
        { key: "X", description: "This email" },
        { key: "⇧J ⇧K", description: "Next or previous" },
        { key: "⌘A", description: "All" },
      ],
    },
    {
      title: "Find",
      keys: [
        { key: "/", description: "Search" },
        { key: "⌘F", description: "Find in email" },
        { key: "⌘K", description: "Commands" },
        { key: "⌘J", description: "Ask AI" },
        ...onlyGmail("⇧N", "Check mail"),
      ],
    },
  ];
}
