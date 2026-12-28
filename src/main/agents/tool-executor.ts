import type { AgentContext, ToolExecutorFn } from "./types";
import type { ToolRegistry } from "./tools/registry";
import type { ProxyContext } from "./tools/types";
import { checkPermission } from "./permission-gate";

/** Runs the tools an AI calls for, as far as this run is allowed to. */
export function createToolExecutor({
  registry,
  context,
  proxies,
  askUser,
}: {
  registry: ToolRegistry;
  context: AgentContext;
  proxies: ProxyContext;
  askUser: (toolName: string, input: unknown, question: string) => Promise<boolean>;
}): ToolExecutorFn {
  return async (toolName, args) => {
    const tool = registry.get(toolName);
    if (!tool) throw new Error(`Unknown tool: ${toolName}`);

    // Before the user is asked, so that their yes is about exactly what then runs
    const input = tool.inputSchema.parse(args);
    const decision = await checkPermission(tool, input, context, proxies);
    if (decision.action === "refuse") throw new Error(decision.reason);
    if (decision.action === "ask" && !(await askUser(toolName, input, decision.question))) {
      throw new Error(`The user said no to ${toolName}`);
    }
    return tool.execute(input, proxies);
  };
}
