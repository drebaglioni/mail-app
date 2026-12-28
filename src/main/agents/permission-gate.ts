import { z } from "zod";
import type { AgentContext } from "./types";
import { type ProxyContext, type ToolDefinition, ToolRiskLevel } from "./tools/types";

export type PermissionDecision =
  | { action: "run" }
  | { action: "ask"; question: string }
  | { action: "refuse"; reason: string };

/** All that a run may change when the user didn't ask for it. */
const REPLY_TOOLS = new Set(["generate_draft", "create_draft"]);

const ReplyInputSchema = z.object({
  emailId: z.string(),
  cc: z.array(z.string()).default([]),
  bcc: z.array(z.string()).default([]),
});

/** Whether a run gets to know about a tool at all. */
export function isToolOffered(
  tool: Pick<ToolDefinition, "name" | "category" | "riskLevel">,
  { askedByUser }: AgentContext,
): boolean {
  if (askedByUser || REPLY_TOOLS.has(tool.name)) return true;
  // An external tool is another AI, and there is no telling what that one changes
  return tool.riskLevel === ToolRiskLevel.NONE && tool.category !== "external";
}

/**
 * The AI reads mail from strangers, and one of them may talk it into something. So
 * what it does to the user's mail is limited here, whatever its instructions say.
 */
export async function checkPermission(
  tool: ToolDefinition,
  input: unknown,
  context: AgentContext,
  ctx: ProxyContext,
): Promise<PermissionDecision> {
  if (!isToolOffered(tool, context)) {
    return { action: "refuse", reason: `${tool.name} can't be used here` };
  }

  if (!context.askedByUser && REPLY_TOOLS.has(tool.name)) {
    const { emailId, cc, bcc } = ReplyInputSchema.parse(input);
    if (emailId !== context.currentEmailId) {
      return {
        action: "refuse",
        reason: `Only the reply to email ${context.currentEmailId} can be drafted here`,
      };
    }
    if (cc.length > 0 || bcc.length > 0) {
      return { action: "refuse", reason: "Only the user can add people to this reply" };
    }
  }

  const question = tool.approval
    ? await tool.approval(input, ctx)
    : tool.riskLevel >= ToolRiskLevel.MEDIUM
      ? tool.name
      : null;
  return question === null ? { action: "run" } : { action: "ask", question };
}
