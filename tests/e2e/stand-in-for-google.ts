/**
 * Runs the app the way a user does. The other tests start with sample mail and
 * never connect to anything. Here, a small server stands in for Google.
 */
import { _electron as electron, type ElectronApplication, type TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import path from "path";
import { fileURLToPath } from "url";

const APP = fileURLToPath(new URL("../../out/main/index.js", import.meta.url));

/** Sends whatever is meant for Google to the test instead, then starts the app. */
const MAIN = `
const http = require("node:http");
const https = require("node:https");
https.request = (url, options, onResponse) => {
  const { pathname, search } = new URL(url);
  const { method, headers, signal } = options;
  return http.request(
    { method, headers, signal, host: "127.0.0.1", port: process.env.GOOGLE_PORT, path: pathname + search },
    onResponse,
  );
};
// On Linux, tests run on a screen of their own. A window that isn't shown draws once
// a second, and every click waits for that.
if (process.platform === "linux") {
  require("electron").app.on("browser-window-created", (_, window) =>
    window.once("ready-to-show", () => window.showInactive()),
  );
}
require(process.env.EXO_MAIN);
`;

type Message = {
  id: string;
  from: string;
  subject: string;
  text: string;
  /** A text file that came with it. */
  file?: { name: string; text: string };
};
type Mood = "answers" | "says nothing" | "hangs up" | "hangs up while confirming it" | "refuses";

const encoded = (text: string) => ({
  size: text.length,
  data: Buffer.from(text).toString("base64url"),
});

const partsOf = ({ text, file }: Message, type: string) =>
  file
    ? {
        mimeType: "multipart/mixed",
        parts: [
          { partId: "0", mimeType: type, filename: "", body: encoded(text) },
          {
            partId: "1",
            mimeType: "text/plain",
            filename: file.name,
            body: { attachmentId: "file", size: file.text.length },
          },
        ],
      }
    : { mimeType: type, body: encoded(text) };

const gmailMessage = (
  message: Message,
  { to = "me@example.com", label = "INBOX", type = "text/plain" } = {},
) => ({
  id: message.id,
  threadId: message.id,
  labelIds: [label],
  snippet: message.text,
  internalDate: String(Date.now()),
  payload: {
    ...partsOf(message, type),
    headers: [
      { name: "From", value: message.from },
      { name: "To", value: to },
      { name: "Subject", value: message.subject },
      { name: "Date", value: new Date().toUTCString() },
    ],
  },
});

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

/** Good enough for the short emails in these tests, which are sent as they are. */
const header = (raw: string, name: string) =>
  raw.match(new RegExp(`^${name}: (.*)$`, "m"))?.[1].trim() ?? "";
const htmlOf = (raw: string) =>
  raw.match(/Content-Type: text\/html[^]*?\r\n\r\n([^]*?)(\r\n--|$)/)?.[1] ?? "";

export async function startGoogle(first: Message) {
  const inbox = [first];
  const asked: string[] = [];
  const sent: string[] = [];
  const sentAt: number[] = [];
  const waiting: ServerResponse[] = [];
  let mood: Mood = "answers";
  let hangsUpOn = "";
  let refusal = { on: "", status: 0, error: {} };

  const answerTo = (url: string): object => {
    const { pathname, searchParams } = new URL(url, "http://google");
    if (pathname === "/token") return { access_token: "fresh", expires_in: 3600 };
    if (pathname.endsWith("/messages/send")) return { id: `sent${sent.length}`, threadId: "sent" };
    if (pathname.endsWith("/profile")) {
      return { emailAddress: "me@example.com", messagesTotal: 1, historyId: String(inbox.length) };
    }
    if (pathname.endsWith("/history")) {
      const added = inbox.slice(Number(searchParams.get("startHistoryId")));
      return {
        historyId: String(inbox.length),
        history: added.map((message) => ({
          id: String(inbox.length),
          messagesAdded: [{ message: { ...gmailMessage(message), payload: undefined } }],
        })),
      };
    }
    if (pathname.endsWith("/messages")) {
      const isInbox = searchParams.getAll("labelIds").includes("INBOX");
      if (isInbox) return { messages: inbox.map(({ id }) => ({ id, threadId: id })) };
      const since = searchParams.get("q")?.match(/^in:sent after:(\d+)/)?.[1];
      const found = sentAt.map((at, i) => ({ id: `sent${i + 1}`, at }));
      return { messages: since ? found.filter(({ at }) => at >= Number(since) * 1000) : [] };
    }
    const raw = sent.find((_, i) => pathname.endsWith(`/messages/sent${i + 1}`));
    if (raw) {
      return gmailMessage(
        {
          id: "sent",
          from: header(raw, "From"),
          subject: header(raw, "Subject"),
          text: htmlOf(raw),
        },
        { to: header(raw, "To"), label: "SENT", type: "text/html" },
      );
    }
    const message = inbox.find(({ id }) => pathname.includes(`/messages/${id}`));
    if (message?.file && pathname.endsWith("/attachments/file")) return encoded(message.file.text);
    return message ? gmailMessage(message) : {};
  };

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = request.url ?? "";
    asked.push(url);
    if (mood === "hangs up" && url.includes(hangsUpOn)) return void request.socket.destroy();
    if (mood === "says nothing") return void waiting.push(response);
    if (mood === "refuses" && url.includes(refusal.on)) {
      response.writeHead(refusal.status, { "content-type": "application/json" });
      return void response.end(JSON.stringify({ error: refusal.error }));
    }
    const body = await bodyOf(request);
    if (url.includes("/messages/send")) {
      sent.push(Buffer.from(JSON.parse(body).raw, "base64url").toString());
      sentAt.push(Date.now());
      if (mood === "hangs up while confirming it") {
        return void response.write("{", () => request.socket.destroy());
      }
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(answerTo(url)));
  };
  const server = createServer((request, response) => void answer(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No port");

  const refuse = (on: string, status: number, error: string | object) => {
    mood = "refuses";
    refusal = { on, status, error };
  };

  return {
    port: address.port,
    /** The addresses the app has asked for. */
    asked,
    /** The emails the app has sent, as they went over the line. */
    sent,
    receive: (message: Message) => void inbox.push(message),
    answer: () => {
      mood = "answers";
    },
    sayNothing: () => {
      asked.length = 0;
      mood = "says nothing";
    },
    /** On everything, or only on what has this in its address. */
    hangUp: (on = "") => {
      mood = "hangs up";
      hangsUpOn = on;
      for (const response of waiting.splice(0)) response.socket?.destroy();
    },
    hangUpWhileConfirming: () => {
      mood = "hangs up while confirming it";
    },
    /** Whatever has this in its address, with an error in Google's own words. */
    refuse,
    endSignIn: () => refuse("", 401, { code: 401, message: "Invalid Credentials" }),
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * The app with a folder for its data that nothing else uses, signed in to one account
 * unless it's to start like on a new computer.
 */
export function installApp(testInfo: TestInfo, googlePort: number, { isNew = false } = {}) {
  const folder = testInfo.outputPath("app");
  const saved = (name: string) => path.join(folder, ".dev-data", name);
  mkdirSync(saved("."), { recursive: true });
  writeFileSync(
    path.join(folder, "package.json"),
    '{"name":"exo-start","version":"1.0.0","main":"main.cjs"}',
  );
  writeFileSync(path.join(folder, "main.cjs"), MAIN);
  if (!isNew) {
    writeFileSync(saved("credentials.json"), '{"client_id":"id","client_secret":"secret"}');
    const signIn = { access_token: "old", refresh_token: "lasting", expiry_date: 1 };
    writeFileSync(saved("tokens.json"), JSON.stringify(signIn));
  }

  const start = async (look: "new" | "classic" = "new"): Promise<ElectronApplication> => {
    const env = { ...process.env };
    delete env.EXO_DEMO_MODE;
    delete env.EXO_TEST_MODE;
    return electron.launch({
      args: [folder],
      env: {
        ...env,
        NODE_ENV: "test",
        EXO_INBOX_DESIGN: look,
        EXO_MAIN: APP,
        GOOGLE_PORT: String(googlePort),
        // Nobody is signed in here, so no plan or key is used up by the test. A test
        // that needs answers puts its own `codex` into the folder.
        PATH: [folder, env.PATH].join(path.delimiter),
        CODEX_HOME: folder,
        ANTHROPIC_API_KEY: "",
      },
    });
  };
  return { folder, saved, start };
}
