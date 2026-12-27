import { EventEmitter } from "events";
import { randomUUID } from "crypto";
import { networkMonitor } from "./network-monitor";
import { isNetworkError } from "./network-errors";
import { finishBeforeQuitting } from "./unfinished-work";
import {
  insertOutboxMessage,
  getOutboxStats,
  getOutboxItems,
  getOutboxItem,
  updateOutboxStatus,
  resumeInterruptedOutbox,
  deleteOutboxItem,
  type OutboxItem,
  type OutboxStats,
} from "../db";
import { isAuthError, type GmailClient } from "./gmail-client";
import type { Email } from "../../shared/types";
import { splitAddressList } from "../../shared/utils/address-parsing";
import { extractEmail } from "../utils/address-formatting";
import { createLogger } from "./logger";

const log = createLogger("outbox");

/** An email to send, without how far it got. */
export type OutboxMessage = Pick<
  OutboxItem,
  | "accountId"
  | "type"
  | "threadId"
  | "from"
  | "to"
  | "cc"
  | "bcc"
  | "subject"
  | "bodyHtml"
  | "bodyText"
  | "inReplyTo"
  | "references"
  | "attachments"
>;

type Sent = { id: string; threadId: string };
type ClientResolver = (accountId: string) => GmailClient | null;

// Events emitted by the outbox service
type OutboxEvent = "sent" | "failed" | "statsChanged";

const MAX_TRIES = 3;
const TRY_AGAIN_MS = 1000;
/** How far the clock of this computer can be from Gmail's. */
const CLOCK_DIFFERENCE_MS = 10 * 60 * 1000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : "Send failed");

/** The first words of an email, without the markup and line breaks that sending can change. */
const firstWords = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
    .toLowerCase();

const firstAddress = (list: string[]) => extractEmail(list[0] ?? "").toLowerCase();

const isSameEmail = (sent: Email, item: OutboxItem) =>
  sent.subject.toLowerCase() === item.subject.toLowerCase() &&
  firstAddress(splitAddressList(sent.to)) === firstAddress(item.to) &&
  firstWords(sent.body) === firstWords(item.bodyHtml);

/**
 * The emails that are still to be sent. Every email comes through here, sent now
 * or scheduled: it is stored first and leaves only once Gmail has it. So it also
 * goes out when the app is closed or loses the network on the way.
 */
class OutboxService extends EventEmitter {
  private clientResolver?: ClientResolver;
  private processing = false;
  private hasMore = false;

  /** The resolver returns nothing for an account that isn't connected. */
  start(clientResolver: ClientResolver): void {
    this.clientResolver = clientResolver;
    resumeInterruptedOutbox();
  }

  getStats(accountId?: string): OutboxStats {
    return getOutboxStats(accountId);
  }

  getItems(accountId?: string): OutboxItem[] {
    return getOutboxItems(accountId);
  }

  getItem(id: string): OutboxItem | null {
    return getOutboxItem(id);
  }

  /** Stores an email, so that it can be sent from there. */
  add(message: OutboxMessage): OutboxItem {
    const now = Date.now();
    const item: OutboxItem = {
      ...message,
      id: randomUUID(),
      status: "pending",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    insertOutboxMessage(item);
    return item;
  }

  /**
   * Sends an email that was just added. Returns null if it has to wait for the
   * network or the account. Rejects if Gmail refuses it.
   */
  async send(item: OutboxItem): Promise<Sent | null> {
    const client = networkMonitor.isOnline ? this.clientResolver?.(item.accountId) : null;
    if (!client) {
      this.emit("statsChanged", this.getStats());
      return null;
    }
    try {
      const sent = await this.deliver(item, client);
      if (sent) deleteOutboxItem(item.id);
      return sent;
    } catch (error) {
      updateOutboxStatus(item.id, "failed", errorText(error));
      this.emit("statsChanged", this.getStats());
      throw error;
    }
  }

  /** Tries again to send an email that Gmail refused. */
  async retry(id: string): Promise<boolean> {
    if (getOutboxItem(id)?.status !== "failed") return false;
    updateOutboxStatus(id, "pending");
    await this.processQueue();
    return true;
  }

  /** Takes out an email, unless it is on its way. */
  remove(id: string): boolean {
    const item = getOutboxItem(id);
    if (!item || item.status === "sending") return false;
    deleteOutboxItem(id);
    log.info(`[Outbox] Removed message ${id}`);
    this.emit("statsChanged", this.getStats());
    return true;
  }

  /** Sends whatever is waiting, if there is a network. */
  async processQueue(): Promise<void> {
    const stats = this.getStats();
    if (stats.pending === 0) return;
    this.emit("statsChanged", stats);
    if (!networkMonitor.isOnline) return;
    if (this.processing) {
      this.hasMore = true;
      return;
    }

    this.processing = true;
    this.hasMore = false;
    try {
      await finishBeforeQuitting(this.sendWaiting());
    } catch (error) {
      log.error({ err: error }, "[Outbox] Error processing queue");
    } finally {
      this.processing = false;
    }
    if (this.hasMore) setTimeout(() => void this.processQueue(), TRY_AGAIN_MS);
  }

  /** Oldest first, one at a time: Gmail limits how fast emails can be sent. */
  private async sendWaiting(): Promise<void> {
    const waiting = getOutboxItems().filter(({ status }) => status === "pending");
    for (const { id, accountId } of waiting.reverse()) {
      if (!networkMonitor.isOnline) return;
      const client = this.clientResolver?.(accountId);
      // Looked up again, because it can be taken out while others are sent
      const item = getOutboxItem(id);
      if (!client || item?.status !== "pending") continue;

      try {
        const sent = await this.deliver(item, client);
        if (!sent) continue;
        deleteOutboxItem(id);
        log.info(`[Outbox] Sent message ${id}, Gmail ID: ${sent.id}`);
        this.emit("sent", { id, gmailId: sent.id, threadId: sent.threadId });
      } catch (error) {
        this.handleRefusal(item, errorText(error));
      }
      this.emit("statsChanged", this.getStats());
    }
  }

  /** Returns null if it has to wait. Rejects if Gmail refuses the email. */
  private async deliver(item: OutboxItem, client: GmailClient): Promise<Sent | null> {
    updateOutboxStatus(item.id, "sending");
    try {
      const { firstTriedAt } = item;
      const found = firstTriedAt && (await this.findInSent(item, firstTriedAt, client));
      return found || (await client.sendMessage(item));
    } catch (error) {
      const isNetworkGone = isNetworkError(error);
      // Signing in again sends what was waiting for that
      if (!isNetworkGone && !isAuthError(error)) throw error;
      log.info(`[Outbox] Message ${item.id} has to wait: ${errorText(error)}`);
      updateOutboxStatus(item.id, "pending", errorText(error));
      if (isNetworkGone) networkMonitor.setOffline();
      this.emit("statsChanged", this.getStats());
      return null;
    }
  }

  /**
   * If the connection broke off or the app was closed while an email was on its
   * way, Gmail may have it all the same. Sending it again would send it twice.
   */
  private async findInSent(
    item: OutboxItem,
    firstTriedAt: number,
    client: GmailClient,
  ): Promise<Sent | null> {
    const since = Math.floor((firstTriedAt - CLOCK_DIFFERENCE_MS) / 1000);
    const to = firstAddress(item.to);
    const search = ["in:sent", `after:${since}`, to && `to:${to}`].filter(Boolean).join(" ");
    try {
      const { results } = await client.searchEmails(search, 50);
      for (const { id } of results) {
        const sent = await client.readEmail(id);
        if (sent && isSameEmail(sent, item)) return { id, threadId: sent.threadId };
      }
    } catch (error) {
      if (isNetworkError(error)) throw error;
      // Better to risk sending it twice than not at all
      log.warn({ err: error }, `[Outbox] Couldn't check whether ${item.id} was sent`);
    }
    return null;
  }

  private handleRefusal(item: OutboxItem, error: string): void {
    const tries = item.retryCount + 1;
    const permanent = tries >= MAX_TRIES;
    updateOutboxStatus(item.id, permanent ? "failed" : "pending", error, true);
    if (!permanent) this.hasMore = true;
    log.warn(`[Outbox] Message ${item.id} refused (${tries}/${MAX_TRIES}): ${error}`);
    this.emit("failed", { id: item.id, error, permanent, retryCount: tries });
  }

  // Type-safe event methods
  on(event: OutboxEvent, listener: (...args: unknown[]) => void): this {
    return super.on(event, listener);
  }

  off(event: OutboxEvent, listener: (...args: unknown[]) => void): this {
    return super.off(event, listener);
  }

  emit(event: OutboxEvent, ...args: unknown[]): boolean {
    return super.emit(event, ...args);
  }
}

// Export singleton instance
export const outboxService = new OutboxService();
