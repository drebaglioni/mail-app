import { EventEmitter } from "events";
import { getScheduledMessageStats, moveDueMessagesToOutbox } from "../db";
import type { ScheduledMessageStats } from "../../shared/types";
import { createLogger } from "./logger";
import { outboxService } from "./outbox-service";

const log = createLogger("scheduled-send");

const CHECK_INTERVAL_MS = 30_000;

/** Hands emails to the outbox when it is their time. */
class ScheduledSendService extends EventEmitter {
  private timer: ReturnType<typeof setInterval> | null = null;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.sendDue(), CHECK_INTERVAL_MS);
    // What came due while the app was closed
    this.sendDue();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private sendDue(): void {
    const count = moveDueMessagesToOutbox();
    if (count === 0) return;
    log.info(`[ScheduledSend] ${count} message(s) due`);
    this.emit("statsChanged", getScheduledMessageStats());
    void outboxService.processQueue();
  }

  on(event: "statsChanged", listener: (stats: ScheduledMessageStats) => void): this {
    return super.on(event, listener);
  }

  emit(event: "statsChanged", stats: ScheduledMessageStats): boolean {
    return super.emit(event, stats);
  }
}

// Export singleton instance
export const scheduledSendService = new ScheduledSendService();
