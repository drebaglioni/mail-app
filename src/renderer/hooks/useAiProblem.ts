import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { IpcResponse } from "../../shared/types";

/** What keeps AI from working, in words for the user, or null. */
export function useAiProblem(): string | null {
  const { data, refetch } = useQuery({
    queryKey: ["ai-problem"],
    queryFn: async () => {
      const result: IpcResponse<string | null> = await window.api.settings.aiProblem();
      return result.success ? result.data : null;
    },
  });
  useEffect(() => window.api.settings.onAiProblemChange(() => void refetch()), [refetch]);
  return data ?? null;
}
