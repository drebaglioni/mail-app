import { useEffect } from "react";
import { useAppStore } from "../store";
import { LearnedToast } from "./LearnedToast";

/** Shown when Exo learns something from how a drafted reply was edited. */
export function DraftEditLearnedToast() {
  const learned = useAppStore((s) => s.draftEditLearned);
  const setLearned = useAppStore((s) => s.setDraftEditLearned);
  const clear = useAppStore((s) => s.clearDraftEditLearned);

  useEffect(() => window.api?.memory?.onDraftEditLearned?.(setLearned), [setLearned]);

  return learned && <LearnedToast learned={learned} from="your edits" onClose={clear} />;
}
