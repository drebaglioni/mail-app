import { useEffect, useState, type KeyboardEvent } from "react";

const TONES = [
  { label: "Shorter", request: "Make this shorter. Keep every fact and answer." },
  { label: "Warmer", request: "Make this warmer and friendlier, without adding new facts." },
  { label: "More formal", request: "Make this more formal, without adding new facts." },
];

/** Quick rewrites of the reply, and a line to ask for any other. */
export function Rewrites({
  isRewriting,
  canRewrite,
  onRewrite,
  onUndo,
  onOwnRequest,
}: {
  isRewriting: boolean;
  canRewrite: boolean;
  /** Resolves to whether it worked. */
  onRewrite: (request: string) => Promise<boolean>;
  /** Missing until there is a rewrite to undo. */
  onUndo?: () => void;
  /** Runs after a rewrite that the user put into words themselves. */
  onOwnRequest: (request: string) => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const [request, setRequest] = useState("");

  useEffect(() => {
    const toggle = () => setIsAsking((wasAsking) => !wasAsking);
    window.addEventListener("toggle-ai-refine", toggle);
    return () => window.removeEventListener("toggle-ai-refine", toggle);
  }, []);

  const handleKeyDown = async (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setIsAsking(false);
      return;
    }
    // With ⌘ or Ctrl it sends the reply instead
    if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    const words = request.trim();
    if (words && (await onRewrite(words))) {
      setRequest("");
      onOwnRequest(words);
    }
  };

  return (
    <div className="inbox-tones" aria-busy={isRewriting}>
      {isRewriting ? (
        <span role="status">Rewriting…</span>
      ) : (
        <>
          {onUndo && <button onClick={onUndo}>Undo rewrite</button>}
          {isAsking ? (
            <input
              autoFocus
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => void handleKeyDown(e)}
              disabled={!canRewrite}
              placeholder="How should it change?"
              aria-label="How should it change?"
            />
          ) : (
            <>
              {TONES.map((tone) => (
                <button
                  key={tone.label}
                  disabled={!canRewrite}
                  onClick={() => void onRewrite(tone.request)}
                >
                  {tone.label}
                </button>
              ))}
              <button
                disabled={!canRewrite}
                onClick={() => setIsAsking(true)}
                title="Ask for any change (⌘⇧E)"
              >
                Other
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
