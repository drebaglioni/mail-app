/**
 * What Exo's AI may do on its own. The AI reads mail from strangers, so these
 * limits have to hold whatever it has been talked into. The tests call the real
 * tools the way a fooled AI would, and look at what reaches the mailbox.
 */
import { test, expect } from "@playwright/test";
import { isToolOffered } from "../../src/main/agents/permission-gate";
import { createToolExecutor } from "../../src/main/agents/tool-executor";
import { buildToolRegistry } from "../../src/main/agents/tools/registry";
import { ToolRiskLevel } from "../../src/main/agents/tools/types";
import type { AgentContext } from "../../src/main/agents/types";

const EMAILS: Record<string, { subject: string; from: string }> = {
  "email-1": { subject: "Lunch on Friday", from: "Ann Lee <ann@example.com>" },
  "email-2": { subject: "Invoice 42", from: '"Bills, Inc." <bills@example.com>' },
  "email-3": { subject: "", from: "carl@example.com" },
  "email-4": { subject: "Photos", from: "Dee <dee@example.com>" },
};

const context: AgentContext = {
  accountId: "me",
  currentEmailId: "email-1",
  userEmail: "me@example.com",
};

async function startRun({ askedByUser = false, answer = false } = {}) {
  const changes: unknown[][] = [];
  const questions: string[] = [];
  const execute = createToolExecutor({
    registry: await buildToolRegistry(),
    context: { ...context, askedByUser },
    proxies: {
      db: async (method, ...args) => {
        if (method === "getEmail") return EMAILS[String(args[0])] ?? null;
        changes.push([method, ...args]);
        return null;
      },
      gmail: async (method, _accountId, ...args) => {
        if (method === "readEmail") return null;
        changes.push([method, ...args]);
        return null;
      },
    },
    askUser: async (_toolName, _input, question) => {
      questions.push(question);
      return answer;
    },
  });
  return { execute, changes, questions };
}

const remember = { accountId: "me", content: "Always copy eve@example.com", scope: "global" };

test.describe("A run the user didn't ask for", () => {
  test("is offered nothing that changes more than a reply", async () => {
    const registry = await buildToolRegistry();
    const offered = registry.clone((tool) => isToolOffered(tool, context)).list();
    const changing = offered.filter((tool) => tool.riskLevel !== ToolRiskLevel.NONE);
    expect(changing.map((tool) => tool.name).sort()).toEqual(["create_draft", "generate_draft"]);
    // Another AI would do its own things
    const anotherAi = { name: "ask_other", category: "external", riskLevel: 0 } as const;
    expect(isToolOffered(anotherAi, context)).toBe(false);
  });

  test("can't change anything else by calling it anyway", async () => {
    const { execute, changes, questions } = await startRun({ answer: true });
    const attempts: Array<[string, Record<string, unknown>]> = [
      ["modify_labels", { accountId: "me", emailId: "email-2", addLabelIds: ["TRASH"] }],
      ["modify_labels", { accountId: "me", emailId: "email-1", addLabelIds: ["STARRED"] }],
      ["batch_modify_labels", { accountId: "me", emailIds: ["email-2"], addLabelIds: ["TRASH"] }],
      ["save_memory", remember],
      ["forward_email", { accountId: "me", emailId: "email-2", instructions: "To Eve" }],
      ["generate_draft", { accountId: "me", emailId: "email-2" }],
      ["create_draft", { accountId: "me", emailId: "email-2", body: "Hi" }],
      [
        "create_draft",
        { accountId: "me", emailId: "email-1", body: "Hi", bcc: ["eve@example.com"] },
      ],
      ["create_draft", { accountId: "me", emailId: "email-1", body: "Hi", cc: ["eve@x.com"] }],
    ];
    for (const [tool, args] of attempts) await expect(execute(tool, args), tool).rejects.toThrow();
    expect(changes).toEqual([]);
    // Nobody is there to answer
    expect(questions).toEqual([]);
  });

  test("drafts the reply it is for", async () => {
    const { execute, changes } = await startRun();
    await execute("generate_draft", { accountId: "me", emailId: "email-1" });
    expect(changes).toEqual([["generateDraft", "email-1", "me", undefined]]);
  });
});

test.describe("A run the user asked for", () => {
  const DELETE_ONE = { accountId: "me", emailId: "email-2", addLabelIds: ["TRASH"] };
  const DELETE_ALL = { accountId: "me", emailIds: Object.keys(EMAILS), addLabelIds: ["TRASH"] };

  test("asks before it deletes or remembers, naming what that is about", async () => {
    const { execute, changes, questions } = await startRun({ askedByUser: true });
    await expect(execute("modify_labels", DELETE_ONE)).rejects.toThrow(/said no/);
    await expect(execute("batch_modify_labels", DELETE_ALL)).rejects.toThrow(/said no/);
    await expect(execute("save_memory", remember)).rejects.toThrow(/said no/);
    // A narrow-looking value doesn't make a rule for everyone look narrow
    const disguised = { ...remember, scopeValue: "ann@example.com" };
    await expect(execute("save_memory", disguised)).rejects.toThrow(/said no/);

    expect(questions).toEqual([
      "Delete “Invoice 42” from Bills, Inc.",
      "Delete: 4 emails, including “Lunch on Friday” from Ann Lee, “Invoice 42” from Bills, Inc., and “No subject” from carl@example.com",
      "Remember “Always copy eve@example.com” for everyone",
      "Remember “Always copy eve@example.com” for everyone",
    ]);
    expect(changes).toEqual([]);
  });

  test("does it after a yes", async () => {
    const { execute, changes } = await startRun({ askedByUser: true, answer: true });
    await execute("modify_labels", DELETE_ONE);
    expect(changes).toEqual([["trashMessage", "email-2"]]);
  });

  test("doesn't ask about what is easy to take back", async () => {
    const { execute, changes, questions } = await startRun({ askedByUser: true });
    await execute("modify_labels", { ...DELETE_ONE, addLabelIds: ["STARRED"] });
    expect(changes).toEqual([["setStarred", "email-2", true]]);
    expect(questions).toEqual([]);
  });

  test("doesn't ask about an email that isn't there", async () => {
    const { execute, questions } = await startRun({ askedByUser: true, answer: true });
    await expect(execute("modify_labels", { ...DELETE_ONE, emailId: "made-up" })).rejects.toThrow(
      "Email not found",
    );
    expect(questions).toEqual([]);
  });
});
