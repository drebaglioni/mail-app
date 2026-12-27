import { useEffect, useState } from "react";
import { MenuItem, MenuList } from "./Menu";

const REWRITES = [
  { label: "Shorter", request: "Make this shorter. Keep every fact and answer." },
  { label: "Friendlier", request: "Make this warmer and friendlier, without adding new facts." },
  { label: "More formal", request: "Make this more formal, without adding new facts." },
];

/** Ways to have the reply rewritten, and a line to ask for any other. */
export function RewriteMenu({
  isRewriting,
  isDisabled,
  onRewrite,
}: {
  isRewriting: boolean;
  isDisabled: boolean;
  onRewrite: (request: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [request, setRequest] = useState("");
  const close = () => setIsOpen(false);

  useEffect(() => {
    if (isDisabled) return;
    const toggle = () => setIsOpen((wasOpen) => !wasOpen);
    window.addEventListener("toggle-ai-refine", toggle);
    return () => window.removeEventListener("toggle-ai-refine", toggle);
  }, [isDisabled]);

  return (
    <div className="inbox-more">
      <button
        aria-haspopup="menu"
        aria-expanded={isOpen}
        disabled={isDisabled || isRewriting}
        // Keeps the open menu's blur from closing it before this click toggles it
        onMouseDown={(e) => isOpen && e.preventDefault()}
        onClick={() => setIsOpen(!isOpen)}
        title="Rewrite (⌘⇧E)"
      >
        {isRewriting ? "Rewriting" : "Rewrite"}
      </button>
      {isOpen && (
        <MenuList label="Rewrite" onClose={close}>
          <input
            autoFocus
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing || !request.trim()) return;
              e.preventDefault();
              onRewrite(request.trim());
              setRequest("");
              close();
            }}
            placeholder="Say what to change"
            aria-label="Say what to change"
          />
          {REWRITES.map(({ label, request }) => (
            <MenuItem key={label} onClick={() => onRewrite(request)}>
              {label}
            </MenuItem>
          ))}
        </MenuList>
      )}
    </div>
  );
}
