import { ipcMain } from "electron";
import { GmailClient } from "../services/gmail-client";
import { getEmail, saveAccount, getAccounts } from "../db";
import { getEmailSyncService } from "./sync.ipc";
import type { IpcResponse, DashboardEmail, GmailAuthStatus } from "../../shared/types";
import { DEMO_INBOX_EMAILS, DEMO_EXPECTED_ANALYSIS } from "../demo/fake-inbox";
import { createLogger } from "../services/logger";

const log = createLogger("gmail-ipc");

const isTestMode = process.env.EXO_TEST_MODE === "true";
const isDemoMode = process.env.EXO_DEMO_MODE === "true";
const useFakeData = isTestMode || isDemoMode;

// Track the client used during initial OAuth so it can be cancelled
let pendingOAuthClient: GmailClient | null = null;

function resolveTargetAccountId(accountId?: string): string {
  const trimmedAccountId = accountId?.trim();
  const accounts = getAccounts();

  if (trimmedAccountId && accounts.some((account) => account.id === trimmedAccountId)) {
    return trimmedAccountId;
  }

  const fallbackAccount = accounts.find((account) => account.isPrimary) ?? accounts[0];
  const fallbackId = fallbackAccount?.id ?? "default";

  if (trimmedAccountId) {
    log.warn(
      `[Gmail] Requested account "${trimmedAccountId}" not found, falling back to "${fallbackId}"`,
    );
  }

  return fallbackId;
}

export function registerGmailIpc(): void {
  // Check authentication status. The first screen waits for this, so it only
  // looks at what is saved.
  ipcMain.handle("gmail:check-auth", async (): Promise<IpcResponse<GmailAuthStatus>> => {
    if (useFakeData) {
      return {
        success: true,
        data: { needsOwnKeys: false, hasCredentials: true, hasTokens: true },
      };
    }

    const client = new GmailClient();
    return {
      success: true,
      data: {
        needsOwnKeys: !client.hasBundledCredentials(),
        hasCredentials: client.hasCredentials(),
        hasTokens: client.hasTokens(),
      },
    };
  });

  // Save credentials
  ipcMain.handle(
    "gmail:save-credentials",
    async (
      _,
      { clientId, clientSecret }: { clientId: string; clientSecret: string },
    ): Promise<IpcResponse<void>> => {
      if (useFakeData) {
        return { success: true, data: undefined };
      }

      try {
        const client = new GmailClient();
        await client.saveCredentials(clientId, clientSecret);
        return { success: true, data: undefined };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }
    },
  );

  // Start OAuth flow
  ipcMain.handle("gmail:start-oauth", async (): Promise<IpcResponse<void>> => {
    if (useFakeData) {
      return { success: true, data: undefined };
    }

    try {
      // Create the client manually so we can track it for cancellation
      const client = new GmailClient("default");
      pendingOAuthClient = client;
      await client.connect();
      pendingOAuthClient = null;

      // Get the user's profile to save the account
      const profile = await client.getProfile();
      const accountId = client.getAccountId();

      // Save the account to the database if not already saved
      const existingAccounts = getAccounts();
      const alreadyExists = existingAccounts.some(
        (a) => a.id === accountId || a.email === profile.emailAddress,
      );

      if (!alreadyExists) {
        const displayName = await client.fetchDisplayName();
        const isPrimary = existingAccounts.length === 0;
        saveAccount(accountId, profile.emailAddress, displayName ?? undefined, isPrimary);
        log.info(`[OAuth] Saved new account: ${profile.emailAddress} (${accountId})`);
      }

      return { success: true, data: undefined };
    } catch (error) {
      pendingOAuthClient = null;
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  });

  // Cancel an in-progress initial OAuth flow
  ipcMain.handle("gmail:cancel-oauth", async (): Promise<void> => {
    if (pendingOAuthClient) {
      pendingOAuthClient.abortOAuth();
      pendingOAuthClient = null;
    }
  });

  // Get single email
  ipcMain.handle(
    "gmail:get-email",
    async (_, { emailId }: { emailId: string }): Promise<IpcResponse<DashboardEmail>> => {
      // In demo mode, find from fake emails
      if (useFakeData) {
        const email = DEMO_INBOX_EMAILS.find((e) => e.id === emailId);
        if (!email) {
          return { success: false, error: "Email not found" };
        }
        const expectedAnalysis = DEMO_EXPECTED_ANALYSIS[email.id];
        return {
          success: true,
          data: {
            ...email,
            analysis: expectedAnalysis
              ? { ...expectedAnalysis, analyzedAt: Date.now() }
              : undefined,
          },
        };
      }

      try {
        const email = getEmail(emailId);
        if (!email) {
          return { success: false, error: "Email not found" };
        }
        return { success: true, data: email };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }
    },
  );

  // Create draft in Gmail
  ipcMain.handle(
    "gmail:create-draft",
    async (
      _,
      {
        emailId,
        body,
        cc,
        bcc,
        accountId,
      }: { emailId: string; body: string; cc?: string[]; bcc?: string[]; accountId?: string },
    ): Promise<IpcResponse<{ draftId: string }>> => {
      // In demo mode, simulate draft creation
      if (useFakeData) {
        log.info(`[DEMO] Creating draft for email ${emailId}`);
        log.info(`[DEMO] Draft body: ${body.substring(0, 100)}...`);
        if (cc?.length) {
          log.info(`[DEMO] CC: ${cc.join(", ")}`);
        }
        if (bcc?.length) {
          log.info(`[DEMO] BCC: ${bcc.join(", ")}`);
        }
        return { success: true, data: { draftId: `demo-draft-${Date.now()}` } };
      }

      try {
        const resolvedAccountId = resolveTargetAccountId(accountId);
        const client = getEmailSyncService().getClientForAccount(resolvedAccountId);
        if (!client) return { success: false, error: "Account not connected" };
        const email = getEmail(emailId);

        if (!email) {
          return { success: false, error: "Email not found" };
        }

        const fromMatch = email.from.match(/<([^>]+)>/);
        const replyTo = fromMatch ? fromMatch[1] : email.from;

        // Format subject
        const subject = email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`;

        const result = await client.createDraft({
          to: replyTo,
          subject,
          body,
          threadId: email.threadId,
          cc,
          bcc,
        });

        // Update draft in database
        const { updateDraftStatus } = await import("../db");
        updateDraftStatus(emailId, "created", result.id);

        return { success: true, data: { draftId: result.id } };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }
    },
  );
}
