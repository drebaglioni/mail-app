/** Every key that does something, in the words its button uses. */
export function shortcutGroups(bindings: "superhuman" | "gmail") {
  const isGmail = bindings === "gmail";
  const onlyGmail = (key: string, description: string) => (isGmail ? [{ key, description }] : []);

  return [
    {
      title: "Getting around",
      keys: [
        { key: "J or ↓", description: "Next email" },
        { key: "K or ↑", description: "Previous email" },
        ...onlyGmail("N", "Next message in this email"),
        ...onlyGmail("P", "Previous message in this email"),
        { key: isGmail ? "O or ↵" : "↵", description: "Write in the reply" },
        { key: "Esc", description: "Close, or go back" },
        { key: "Tab", description: "Next tab" },
        { key: "⇧Tab", description: "Previous tab" },
        { key: "G I", description: "Go to your inbox" },
        ...onlyGmail("G T", "Go to sent mail"),
        ...onlyGmail("G S", "Go to snoozed mail"),
        { key: "G G", description: "Go to the first email" },
        { key: "⇧G", description: "Go to the last email" },
        { key: "⌘,", description: "Settings" },
      ],
    },
    {
      title: "This email",
      keys: [
        { key: isGmail ? "E or Y" : "E", description: "Archive" },
        { key: "H", description: "Snooze" },
        { key: "V", description: "Move to a tab" },
        { key: "I", description: "Needs me, or not for me" },
        { key: "S", description: "Star or unstar" },
        { key: "U", description: "Mark as unread" },
        ...onlyGmail("⇧I", "Mark as read"),
        { key: "#", description: "Delete" },
        ...onlyGmail("Z", "Undo"),
      ],
    },
    {
      title: "Writing",
      keys: [
        { key: "C", description: "Write an email" },
        { key: isGmail ? "R or A" : "R", description: "Reply to everyone" },
        { key: "⇧R", description: "Reply" },
        { key: "F", description: "Forward" },
        { key: "⌘↵", description: "Send" },
        { key: "⌘⇧E", description: "Tell the AI how to rewrite your reply" },
      ],
    },
    {
      title: "Several at once",
      keys: [
        { key: "X", description: "Check this email" },
        { key: "⇧J ⇧K", description: "Check the next or previous one too" },
        { key: "⌘A", description: "Check all of them" },
      ],
    },
    {
      title: "Finding things",
      keys: [
        { key: "/", description: "Search your mail" },
        { key: "⌘F", description: "Find words on this page" },
        { key: "⌘K", description: "Everything you can do" },
        { key: "⌘J", description: "Ask the AI" },
        ...onlyGmail("⇧N", "Check for new mail"),
      ],
    },
  ];
}
