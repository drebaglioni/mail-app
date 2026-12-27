/** As on the keyboard: "e" is the E key, and "R" is R with Shift. */
export function asPrinted(shortcut: string): string {
  if (/^[A-Z]$/.test(shortcut)) return `⇧${shortcut}`;
  return shortcut.toUpperCase();
}

/** Something to press or type, and what it does. */
export function KeyList({ keys }: { keys: ReadonlyArray<{ key: string; description: string }> }) {
  return (
    <dl className="inbox-keys">
      {keys.map(({ key, description }) => (
        <div key={key}>
          <dt>
            <kbd>{key}</kbd>
          </dt>
          <dd>{description}</dd>
        </div>
      ))}
    </dl>
  );
}
