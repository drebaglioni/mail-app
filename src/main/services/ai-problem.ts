import type { AiProblem } from "../../shared/agent-types";

/** A request that failed for a reason every other one would fail for too. */
export class AiProblemError extends Error {
  constructor(readonly problem: AiProblem) {
    super(problem.message);
  }
}

/**
 * Why AI can't answer anything at the moment, if there is a reason. Background work
 * waits while there is one, and the user is told.
 *
 * The process that writes drafts has its own copy of this. What it finds out reaches
 * the app with its error, see AgentCoordinator.
 */
let problem: AiProblem | null = null;
const listeners: Array<() => void> = [];

export function getAiProblem(): AiProblem | null {
  return problem;
}

export function setAiProblem(next: AiProblem | null): void {
  const isNews = next?.message !== problem?.message;
  problem = next;
  if (isNews) for (const tell of listeners) tell();
}

export function onAiProblemChange(listener: () => void): void {
  listeners.push(listener);
}
