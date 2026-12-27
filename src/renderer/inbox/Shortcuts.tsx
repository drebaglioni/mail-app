import { useAppStore } from "../store";
import { shortcutGroups } from "./shortcuts";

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
