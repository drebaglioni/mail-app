import { z } from "zod";
import {
  AGENT_TOOLS,
  AgentRequestSchema,
  type AgentAnswer,
  type AgentToolName,
} from "../../shared/agent-tools";
import { captureException } from "../services/posthog";
import { moveToTab, snooze } from "./file";
import { listMail, readCalendar, readConversation, searchMail } from "./read";
import { Refusal } from "./refusal";
import { showInExo } from "./show";
import { writeEmail, writeReply } from "./write";

function handle<T>(
  { input: schema }: { input: z.ZodType<T> },
  run: (input: T, agent: string) => AgentAnswer | Promise<AgentAnswer>,
) {
  return async (input: unknown, agent: string) => run(schema.parse(input), agent);
}

const TOOLS: Record<AgentToolName, (input: unknown, agent: string) => Promise<AgentAnswer>> = {
  list_mail: handle(AGENT_TOOLS.list_mail, listMail),
  read_conversation: handle(AGENT_TOOLS.read_conversation, readConversation),
  search_mail: handle(AGENT_TOOLS.search_mail, searchMail),
  read_calendar: handle(AGENT_TOOLS.read_calendar, readCalendar),
  write_reply: handle(AGENT_TOOLS.write_reply, writeReply),
  write_email: handle(AGENT_TOOLS.write_email, writeEmail),
  snooze: handle(AGENT_TOOLS.snooze, snooze),
  move_to_tab: handle(AGENT_TOOLS.move_to_tab, moveToTab),
  show_in_exo: handle(AGENT_TOOLS.show_in_exo, showInExo),
};

/** What the user calls it, rather than what the program calls itself. */
function nameOf(agent: string): string {
  if (/claude/i.test(agent)) return "Claude";
  if (/chatgpt|codex|openai/i.test(agent)) return "ChatGPT";
  return agent.trim().slice(0, 40) || "An agent";
}

/** Does what an agent outside Exo asks for, by the same means the user has. */
export async function answerAgent(request: unknown): Promise<AgentAnswer> {
  try {
    const { tool, input, agent } = AgentRequestSchema.parse(request);
    return await TOOLS[tool](input, nameOf(agent));
  } catch (error) {
    if (error instanceof Refusal) return { note: error.message, isError: true };
    if (error instanceof z.ZodError) return { note: z.prettifyError(error), isError: true };
    captureException(error instanceof Error ? error : String(error), { component: "Agents" });
    return { note: "Something went wrong in Exo.", isError: true };
  }
}
