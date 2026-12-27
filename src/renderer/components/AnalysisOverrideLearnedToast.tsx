import { useEffect } from "react";
import { useAppStore } from "../store";
import { LearnedToast } from "./LearnedToast";

/** Shown when Exo learns something from being told it sorted an email wrongly. */
export function AnalysisOverrideLearnedToast() {
  const learned = useAppStore((s) => s.analysisOverrideLearned);
  const setLearned = useAppStore((s) => s.setAnalysisOverrideLearned);
  const clear = useAppStore((s) => s.clearAnalysisOverrideLearned);

  useEffect(() => window.api?.memory?.onAnalysisOverrideLearned?.(setLearned), [setLearned]);

  return learned && <LearnedToast learned={learned} from="your corrections" onClose={clear} />;
}
