import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentTaskInfo } from "../../shared/agent-types";

/** The last question, and what the AI has said about it so far. */
export function AiAnswer({
  task,
  onStop,
  onRetry,
}: {
  task: AgentTaskInfo;
  onStop: () => void;
  onRetry: () => void;
}) {
  // The box only ever asks one AI at a time
  const run = task.runs[task.providerIds[0]];
  // Nested ones come from helpers the AI asked, not from the AI itself
  const events = run.events.filter((event) => !event.nestedRunId);
  const said = events.map((event) => (event.type === "text_delta" ? event.text : "")).join("");
  const problem = events.find((event) => event.type === "error");
  const wants = run.pendingConfirmation;

  return (
    <div className="inbox-answer" aria-live="polite">
      <h3>{task.prompt}</h3>
      {said && (
        <div className="agent-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{said}</ReactMarkdown>
        </div>
      )}
      {task.status === "running" && (
        <p role="status">
          Working on it… <button onClick={onStop}>Stop</button>
        </p>
      )}
      {wants && (
        <p>
          Allow this? {wants.description}{" "}
          <button onClick={() => void window.api.agent.confirm(wants.toolCallId, true)}>
            Allow
          </button>{" "}
          <button onClick={() => void window.api.agent.confirm(wants.toolCallId, false)}>
            Don’t allow
          </button>
        </p>
      )}
      {task.status === "cancelled" && <p>Stopped.</p>}
      {problem && (
        <p role="alert">
          {problem.message === "AGENT_AUTH_REQUIRED"
            ? "The AI isn’t signed in. You can sign in under Settings, Agents."
            : `That didn’t work. ${problem.message}`}{" "}
          <button onClick={onRetry}>Try again</button>
        </p>
      )}
    </div>
  );
}
