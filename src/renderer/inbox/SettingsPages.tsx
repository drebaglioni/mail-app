import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentApp, AgentConnections, AgentSetup } from "../../shared/agent-tools";
import {
  DEFAULT_AGENT_DRAFTER_PROMPT,
  DEFAULT_ANALYSIS_PROMPT,
  DEFAULT_ARCHIVE_READY_PROMPT,
  DEFAULT_DRAFT_PROMPT,
  DEFAULT_MODEL_CONFIG,
  DEFAULT_STYLE_PROMPT,
  type Config,
  type EAConfig,
  type InboxDesign,
  type IpcResponse,
  type ModelConfig,
  type ModelTier,
} from "../../shared/types";
import { useAiProblem } from "../hooks/useAiProblem";
import { useAppStore, type Account } from "../store";
import { Choice, Field, LongText, OnOff, Setting, useSettings } from "./Setting";

interface Answer<T = undefined> {
  success: boolean;
  data?: T;
  error?: string;
}

const THEMES = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["system", "System"],
] as const;
const LOOKS = [
  ["new", "New"],
  ["classic", "Classic"],
] as const satisfies ReadonlyArray<readonly [InboxDesign, string]>;
const KEYS = [
  ["superhuman", "Superhuman"],
  ["gmail", "Gmail"],
] as const;
const DELAYS = [
  [0, "Off"],
  [5, "5s"],
  [10, "10s"],
  [15, "15s"],
  [30, "30s"],
] as const;
const AFTER_REPLY = [
  [false, "Keep"],
  [true, "Archive"],
] as const;

interface GeneralProps {
  version: string;
  update: string;
  onCheckForUpdates: () => void;
}

export function GeneralSettings({ version, update, onCheckForUpdates }: GeneralProps) {
  const { settings, save } = useSettings();
  const store = useAppStore();
  const queryClient = useQueryClient();
  const { data: isMailApp = false } = useQuery({
    queryKey: ["default-mail-app"],
    queryFn: (): Promise<boolean> => window.api.defaultMailApp.isDefault(),
  });
  const setMailApp = useMutation({
    mutationFn: async (wanted: boolean) => {
      await window.api.defaultMailApp.setDefault(wanted);
      const isDefault: boolean = await window.api.defaultMailApp.isDefault();
      queryClient.setQueryData(["default-mail-app"], isDefault);
      if (isDefault !== wanted)
        throw new Error("Couldn’t change it. Try your computer’s settings.");
    },
  });
  const exportLogs = useMutation({
    mutationFn: async () => {
      const result: Answer | undefined = await window.api.settings.exportLogs();
      if (result?.error) throw new Error(result.error);
    },
  });
  if (!settings) return null;

  return (
    <>
      <Choice
        name="Theme"
        options={THEMES}
        value={store.themePreference}
        onChange={async (theme) => {
          const result = await window.api.theme.set(theme);
          if (!result.success) return;
          store.setThemePreference(theme);
          store.setResolvedTheme(result.data.resolved);
        }}
      />
      <Choice
        name="Look"
        options={LOOKS}
        value={store.inboxDesign ?? "new"}
        onChange={(inboxDesign) => {
          store.setInboxDesign(inboxDesign);
          void save({ inboxDesign });
        }}
      />
      <Choice
        name="Shortcuts"
        options={KEYS}
        value={store.keyboardBindings}
        onChange={(keyboardBindings) => {
          store.setKeyboardBindings(keyboardBindings);
          void save({ keyboardBindings });
        }}
      />
      <Choice
        name="Undo send"
        options={DELAYS}
        value={store.undoSendDelaySeconds}
        onChange={(undoSendDelay) => {
          store.setUndoSendDelay(undoSendDelay);
          void save({ undoSendDelay });
        }}
      />
      <Choice
        name="After a reply"
        options={AFTER_REPLY}
        value={store.sendAndArchive}
        onChange={(sendAndArchive) => {
          store.setSendAndArchive(sendAndArchive);
          void save({ sendAndArchive });
        }}
      />
      <OnOff
        name="Email links"
        about={setMailApp.error?.message ?? "Links to an address, in other apps, open here."}
        value={isMailApp}
        onChange={(wanted) => setMailApp.mutate(wanted)}
      />
      <OnOff
        name="Gmail drafts"
        about="Drafts also show up in Gmail."
        value={settings.syncDraftsToGmail ?? false}
        onChange={(syncDraftsToGmail) => void save({ syncDraftsToGmail })}
      />
      <OnOff
        name="Look up senders"
        about="Searches the web for who someone is before drafting a reply."
        value={settings.enableSenderLookup ?? true}
        onChange={(enableSenderLookup) => void save({ enableSenderLookup })}
      />
      <Setting name="Version">
        <div className="inbox-options">
          <span>{version}</span>
          <button onClick={onCheckForUpdates}>Check for updates</button>
        </div>
        {update && <p role="status">{update}</p>}
      </Setting>
      <OnOff
        name="Early versions"
        value={settings.allowPrereleaseUpdates ?? false}
        onChange={(allowPrereleaseUpdates) => void save({ allowPrereleaseUpdates })}
      />
      <Field
        name="GitHub token"
        about="Only if your updates come from a private repository."
        isSecret
        value={settings.githubToken ?? ""}
        onSave={(token) => void save({ githubToken: token || undefined })}
      />
      <Setting name="Logs" about={exportLogs.error?.message ?? "For support. Without your emails."}>
        <div className="inbox-options">
          <button disabled={exportLogs.isPending} onClick={() => exportLogs.mutate()}>
            Export
          </button>
        </div>
      </Setting>
    </>
  );
}

interface AccountProps {
  accounts: Account[];
  /** What's happening while an account is being added. */
  adding: string | null;
  error: string | null;
  onAdd: () => void;
  onSignIn: (id: string) => void;
  onMakePrimary: (id: string) => void;
  onRemove: (id: string) => void;
}

export function AccountSettings({
  accounts,
  adding,
  error,
  onAdd,
  onSignIn,
  onMakePrimary,
  onRemove,
}: AccountProps) {
  return (
    <>
      {accounts.map(({ id, email, isPrimary, isConnected }) => (
        <Setting key={id} name={isPrimary ? "Primary" : ""} about={!isConnected && "Signed out"}>
          <div className="inbox-options">
            <span>{email}</span>
            <i />
            {!isConnected && <button onClick={() => onSignIn(id)}>Sign in</button>}
            {!isPrimary && <button onClick={() => onMakePrimary(id)}>Make primary</button>}
            <button onClick={() => onRemove(id)}>Remove</button>
          </div>
        </Setting>
      ))}
      <Setting name="" about={error ?? (adding && "Finish in your browser.")}>
        <button className={accounts.length ? undefined : "inbox-primary"} onClick={onAdd}>
          {adding ? "Cancel" : "Add account"}
        </button>
      </Setting>
    </>
  );
}

const DEFAULT_MODEL = "gpt-5.5";
const PROVIDERS = [
  ["codex", "ChatGPT plan"],
  ["anthropic", "Claude"],
] as const satisfies ReadonlyArray<readonly [Config["aiProvider"], string]>;
const TIERS = [
  ["haiku", "Haiku"],
  ["sonnet", "Sonnet"],
  ["opus", "Opus"],
] as const satisfies ReadonlyArray<readonly [ModelTier, string]>;
const JOBS = [
  ["analysis", "Sorting"],
  ["drafts", "Drafts"],
  ["refinement", "Rewrites"],
  ["calendaring", "Scheduling"],
  ["archiveReady", "Archiving"],
  ["senderLookup", "Senders"],
  ["agentDrafter", "Research"],
  ["agentChat", "Ask AI"],
] as const satisfies ReadonlyArray<readonly [keyof ModelConfig, string]>;

interface PlanStatus {
  cliAvailable: boolean;
  authenticated: boolean;
}

export function AiSettings() {
  const { settings, save } = useSettings();
  const queryClient = useQueryClient();
  const provider = settings?.aiProvider ?? "codex";
  const plan = useQuery({
    queryKey: ["chatgpt-plan"],
    enabled: provider === "codex",
    queryFn: async (): Promise<PlanStatus> => {
      const result: Answer<PlanStatus> = await window.api.settings.codexAuthStatus();
      return result.data ?? { cliAvailable: false, authenticated: false };
    },
  });
  const test = useMutation({
    mutationFn: async () => {
      await plan.refetch();
      const result: Answer = await window.api.settings.testCodexConnection();
      if (!result.success) throw new Error(result.error ?? "ChatGPT didn’t answer.");
    },
  });
  const problem = useAiProblem();
  if (!settings) return null;

  const change = async (changes: Partial<Config>) => {
    await save(changes);
    await queryClient.invalidateQueries({ queryKey: ["ai-problem"] });
  };
  const models = { ...DEFAULT_MODEL_CONFIG, ...settings.modelConfig };

  return (
    <>
      <Choice
        name="Use"
        options={PROVIDERS}
        value={provider}
        onChange={(aiProvider) => void change({ aiProvider })}
        about={
          provider === "codex"
            ? "Part of the plan you already pay for. Exo never switches to paid credits."
            : "Anthropic bills you for every request, on top of any plan."
        }
      />
      {provider === "codex" ? (
        <>
          <Setting
            name="Status"
            about={
              problem ??
              test.error?.message ??
              (plan.data && !plan.data.authenticated && (
                <>
                  Install Codex, run <code>codex login</code> and choose ChatGPT.
                </>
              ))
            }
          >
            <div className="inbox-options">
              <span>
                {!plan.data
                  ? "Checking"
                  : problem
                    ? "Not working"
                    : plan.data.authenticated
                      ? "Signed in with your plan"
                      : "Not signed in"}
              </span>
              <button disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? "Testing" : test.isSuccess ? "Works" : "Test"}
              </button>
            </div>
          </Setting>
          <Field
            name="Model"
            value={settings.codex?.model ?? DEFAULT_MODEL}
            onSave={(model) =>
              void change({ codex: { ...settings.codex, model: model || DEFAULT_MODEL } })
            }
          />
        </>
      ) : (
        <>
          <Field
            name="API key"
            isSecret
            value={settings.anthropicApiKey ?? ""}
            placeholder="sk-ant-"
            onSave={(key) => void change({ anthropicApiKey: key || undefined })}
          />
          {JOBS.map(([job, name]) => (
            <Choice
              key={job}
              name={name}
              options={TIERS}
              value={models[job]}
              onChange={(tier) => void change({ modelConfig: { ...models, [job]: tier } })}
            />
          ))}
        </>
      )}
    </>
  );
}

const AGENTS = [
  { id: "chatgpt", name: "ChatGPT", other: "Codex" },
  { id: "claude", name: "Claude", other: "Claude Code" },
] as const satisfies ReadonlyArray<{ id: AgentApp; name: string; other: string }>;

/** Which agents outside Exo can work in it. */
export function AgentSettings() {
  const { settings, save } = useSettings();
  const queryClient = useQueryClient();
  const isOpen = settings?.agentAccess ?? false;
  const { data: connections } = useQuery({
    queryKey: ["agent-connections"],
    enabled: isOpen,
    queryFn: (): Promise<AgentConnections> => window.api.agentAccess.getConnections(),
  });
  const change = useMutation({
    mutationFn: async ({ id, isConnected }: { id: AgentApp; isConnected: boolean }) => {
      const { connect, disconnect } = window.api.agentAccess;
      const result: IpcResponse<AgentConnections> = await (isConnected ? disconnect : connect)(id);
      if (!result.success) throw new Error(result.error);
      queryClient.setQueryData(["agent-connections"], result.data);
    },
  });
  const copy = useMutation({
    mutationFn: (setup: AgentSetup) =>
      navigator.clipboard.writeText(JSON.stringify({ mcpServers: { exo: setup } }, null, 2)),
  });
  if (!settings) return null;

  return (
    <>
      <OnOff
        name="Access"
        about="Agents can read your mail and calendar, write drafts, snooze and move emails. Only you can send, archive or delete. What an agent reads goes to the company that makes it."
        value={isOpen}
        onChange={(agentAccess) => void save({ agentAccess })}
      />
      {isOpen &&
        connections &&
        AGENTS.map(({ id, name, other }) => {
          const isConnected = connections.isConnected[id];
          const isLast = change.variables?.id === id;
          return (
            <Setting
              key={id}
              name={name}
              about={
                (isLast && change.error?.message) ||
                (isLast && change.isSuccess && isConnected
                  ? `Restart ${name}, then ask it what needs you in Exo.`
                  : `Includes ${other}.`)
              }
            >
              <div className="inbox-options">
                {isConnected && <span>Connected</span>}
                <button
                  disabled={change.isPending}
                  onClick={() => change.mutate({ id, isConnected })}
                >
                  {isConnected ? "Disconnect" : "Connect"}
                </button>
              </div>
            </Setting>
          );
        })}
      {isOpen && connections && (
        <Setting name="Other agents" about="Paste it into the agent’s settings.">
          <div className="inbox-options">
            <button onClick={() => copy.mutate(connections.setup)}>
              {copy.isSuccess ? "Copied" : "Copy setup"}
            </button>
          </div>
        </Setting>
      )}
    </>
  );
}

const TASKS = {
  analysis: "Sorting an email",
  ask: "Finding what an email asks for",
  "sender-profile": "Looking up a sender",
  "agent-draft": "Drafting a reply",
  "archive-ready": "Checking what can be archived",
} as const;
const DRAFT_STATUS = {
  queued: "Waiting",
  running: "Drafting",
  completed: "Done",
  failed: "Failed",
} as const;

export function ActivitySettings() {
  const { status, queueLength, currentTask, processed, agentDrafts } = useAppStore(
    (state) => state.prefetchProgress,
  );
  return (
    <>
      <Setting name="Now">
        {status === "error"
          ? "Stopped by an error"
          : currentTask
            ? TASKS[currentTask.type]
            : "Idle"}
      </Setting>
      <Setting name="Waiting">{queueLength}</Setting>
      <Setting name="Sorted">{processed.analysis}</Setting>
      <Setting name="Looked up">{processed.senderProfile}</Setting>
      <Setting name="Drafted">{processed.draft}</Setting>
      {agentDrafts?.items.map((draft) => (
        <Setting key={draft.emailId} name={DRAFT_STATUS[draft.status]}>
          {draft.subject}
        </Setting>
      ))}
    </>
  );
}

interface Bucket {
  totalCostCents: number;
  totalCalls: number;
}
interface Usage {
  today: Bucket;
  thisWeek: Bucket;
  thisMonth: Bucket;
  byCaller: Array<{ caller: string; costCents: number; calls: number }>;
}

export function UsageSettings({ onShare }: { onShare: (isShared: boolean) => void }) {
  const { settings, save } = useSettings();
  const { data: usage } = useQuery({
    queryKey: ["usage-stats"],
    queryFn: async (): Promise<Usage | undefined> => {
      const result: Answer<Usage> = await window.api.usage.getStats();
      return result.data;
    },
  });
  if (!settings) return null;
  // The plan has a fixed price, so an amount would only be a guess
  const isPaid = settings.aiProvider === "anthropic";
  const spent = (calls: number, cents: number) =>
    isPaid ? `${calls} for $${(cents / 100).toFixed(2)}` : String(calls);

  return (
    <>
      <OnOff
        name="Share usage"
        about="Sends Exo’s makers crash reports and recordings of the window, with all text hidden."
        value={settings.posthog?.enabled ?? false}
        onChange={(enabled) => {
          void save({ posthog: { enabled, sessionReplay: enabled } });
          onShare(enabled);
        }}
      />
      {usage && (
        <>
          <Setting name="AI today">
            {spent(usage.today.totalCalls, usage.today.totalCostCents)}
          </Setting>
          <Setting name="This week">
            {spent(usage.thisWeek.totalCalls, usage.thisWeek.totalCostCents)}
          </Setting>
          <Setting name="This month">
            {spent(usage.thisMonth.totalCalls, usage.thisMonth.totalCostCents)}
          </Setting>
        </>
      )}
    </>
  );
}

interface Prompts {
  analysisPrompt: string;
  draftPrompt: string;
  stylePrompt: string;
  archiveReadyPrompt: string;
  agentDrafterPrompt: string;
}

const PROMPTS = [
  {
    id: "analysisPrompt",
    name: "Needs a reply",
    about: "Which emails go to the top of the list.",
    original: DEFAULT_ANALYSIS_PROMPT,
  },
  {
    id: "agentDrafterPrompt",
    name: "Research",
    about: "What the AI does before it drafts a reply.",
    original: DEFAULT_AGENT_DRAFTER_PROMPT,
  },
  {
    id: "draftPrompt",
    name: "Drafts",
    about: "How the AI writes a reply.",
    original: DEFAULT_DRAFT_PROMPT,
  },
  {
    id: "archiveReadyPrompt",
    name: "Archiving",
    about: "Which conversations are over.",
    original: DEFAULT_ARCHIVE_READY_PROMPT,
  },
] as const satisfies ReadonlyArray<{
  id: keyof Prompts;
  name: string;
  about: string;
  original: string;
}>;

function usePrompts() {
  const queryClient = useQueryClient();
  const { data: prompts } = useQuery({
    queryKey: ["prompts"],
    queryFn: async (): Promise<Prompts> => {
      const result = await window.api.settings.getPrompts();
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
  });
  const save = useMutation({
    mutationFn: async (changes: Partial<Prompts>) => {
      const result: Answer = await window.api.settings.setPrompts(changes);
      if (!result.success) throw new Error("Couldn’t save");
      await queryClient.invalidateQueries({ queryKey: ["prompts"] });
    },
  });
  return { prompts, save };
}

export function InstructionSettings({ onRedoDrafts }: { onRedoDrafts: () => void }) {
  const { prompts, save } = usePrompts();
  if (!prompts) return null;
  return PROMPTS.map(({ id, name, about, original }) => (
    <LongText
      key={`${id} ${prompts[id]}`}
      name={name}
      about={save.isError && save.variables[id] !== undefined ? save.error.message : about}
      value={prompts[id] || original}
      original={original}
      onSave={(text) => save.mutate({ [id]: text || undefined })}
    >
      {id === "draftPrompt" && (
        <button title="Drafts you haven’t opened are written again" onClick={onRedoDrafts}>
          Redo all drafts
        </button>
      )}
    </LongText>
  ));
}

export function StyleSettings() {
  const { prompts, save } = usePrompts();
  const learn = useMutation({
    mutationFn: async () => {
      const result: Answer<string> = await window.api.style.infer();
      if (!result.data) throw new Error(result.error ?? "Couldn’t learn it");
      await save.mutateAsync({ stylePrompt: result.data });
    },
  });
  if (!prompts) return null;
  return (
    <LongText
      key={prompts.stylePrompt}
      name="How you write"
      about={
        learn.error?.message ??
        save.error?.message ??
        "Drafts also follow your past emails to the same person."
      }
      value={prompts.stylePrompt || DEFAULT_STYLE_PROMPT}
      original={DEFAULT_STYLE_PROMPT}
      onSave={(stylePrompt) => save.mutate({ stylePrompt })}
    >
      <button disabled={learn.isPending} onClick={() => learn.mutate()}>
        {learn.isPending ? "Reading your sent mail" : "Learn from my sent mail"}
      </button>
    </LongText>
  );
}

export function AssistantSettings() {
  const queryClient = useQueryClient();
  const { data: assistant } = useQuery({
    queryKey: ["ea-config"],
    queryFn: async (): Promise<EAConfig> => {
      const result = await window.api.settings.getEA();
      if (!result.success) throw new Error(result.error);
      return result.data;
    },
  });
  const save = useMutation({
    mutationFn: async (next: EAConfig) => {
      const result: Answer = await window.api.settings.setEA(next);
      if (!result.success) throw new Error(result.error ?? "Couldn’t save");
      queryClient.setQueryData(["ea-config"], next);
    },
  });
  if (!assistant) return null;
  // The switch waits for an address, which is all it needs to work
  const next = save.isError ? save.variables : assistant;

  return (
    <>
      <OnOff
        name="Copy in"
        about="On emails about a meeting, and the draft says they’ll find a time."
        value={next.enabled}
        onChange={(enabled) => save.mutate({ ...next, enabled })}
      />
      {next.enabled && (
        <>
          <Field
            name="Name"
            value={next.name ?? ""}
            onSave={(name) => save.mutate({ ...next, name: name || undefined })}
          />
          <Field
            name="Email"
            about={save.error?.message}
            value={next.email ?? ""}
            onSave={(email) => save.mutate({ ...next, email: email || undefined })}
          />
        </>
      )}
    </>
  );
}
