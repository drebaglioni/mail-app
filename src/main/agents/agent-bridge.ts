/**
 * Lets agents on this computer, such as ChatGPT and Claude, use Exo. They start
 * this program themselves and talk to it over stdin and stdout. It holds no mail
 * and decides nothing: every request goes on to the open app.
 */
import { createConnection } from "node:net";
import { json } from "node:stream/consumers";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AGENT_INSTRUCTIONS,
  AGENT_TOOLS,
  AgentAnswerSchema,
  type AgentAnswer,
} from "../../shared/agent-tools";
import { wrapUntrustedEmail } from "../../shared/prompt-safety";
import { version } from "../../../package.json";

const NOT_REACHED =
  "Exo isn't open, or it is closed to agents. Ask the user to open Exo and to turn on agents there, under Settings, Agents.";

async function askExo(request: {
  tool: string;
  input: unknown;
  agent: string;
}): Promise<AgentAnswer> {
  const socket = createConnection(process.argv[2]);
  socket.end(JSON.stringify(request));
  try {
    return AgentAnswerSchema.parse(await json(socket));
  } catch {
    return { note: NOT_REACHED, isError: true };
  }
}

const server = new McpServer(
  { name: "exo", title: "Exo", version },
  { instructions: AGENT_INSTRUCTIONS },
);

for (const [tool, { description, input: inputSchema, isReadOnly }] of Object.entries(AGENT_TOOLS)) {
  server.registerTool(
    tool,
    {
      description,
      inputSchema,
      annotations: {
        readOnlyHint: isReadOnly,
        // All of it stays on this computer and can be undone in Exo
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (input: unknown) => {
      const client = server.server.getClientVersion();
      const agent = client?.title ?? client?.name ?? "";
      const { content, note, isError } = await askExo({ tool, input, agent });
      const texts = [
        ...(content === undefined ? [] : [wrapUntrustedEmail(JSON.stringify(content))]),
        ...(note === undefined ? [] : [note]),
      ];
      return { content: texts.map((text) => ({ type: "text" as const, text })), isError };
    },
  );
}

void server.connect(new StdioServerTransport());
