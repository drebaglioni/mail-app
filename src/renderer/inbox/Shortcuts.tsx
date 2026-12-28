import { useAppStore } from "../store";

/** Every key that does something, in the words its button uses. */
function shortcutGroups(bindings: "superhuman" | "gmail") {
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

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const bindings = useAppStore((s) => s.keyboardBindings);
  return (
    <section className="inbox-page" aria-label="Shortcuts">
      <h1>Shortcuts</h1>
      <div className="inbox-read">
        {shortcutGroups(bindings).map(({ title, keys }) => (
          <section key={title} className="inbox-section">
            <h2 className="inbox-label">{title}</h2>
            <dl className="inbox-keys">
              {keys.map(({ key, description }) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <footer className="inbox-dock">
        <button className="inbox-primary" onClick={onClose}>
          Close
        </button>
      </footer>
    </section>
  );
}
