import { EventEmitter } from "events";
import { net, powerMonitor } from "electron";
import { createLogger } from "./logger";

const log = createLogger("network");

type NetworkEvent = "online" | "offline";

const RECHECK_MS = 30_000;

class NetworkMonitor extends EventEmitter {
  private _isOnline: boolean = true;
  private initialized: boolean = false;
  private recheck?: ReturnType<typeof setInterval>;

  /**
   * Initialize the network monitor.
   * Should be called after app.whenReady()
   */
  init(): void {
    if (this.initialized) return;
    this.checkStatus();

    // Listen for system wake from sleep - check connectivity
    powerMonitor.on("resume", () => {
      // Small delay to let network reconnect after wake
      setTimeout(() => this.checkStatus(), 1000);
    });

    this.initialized = true;
  }

  /**
   * Get current online status
   */
  get isOnline(): boolean {
    return this._isOnline;
  }

  /**
   * Update network status from renderer process (navigator.onLine)
   * The renderer can detect network changes more reliably in some cases
   */
  updateFromRenderer(online: boolean): void {
    this.update(online);
  }

  /**
   * Force set offline (called when we detect a network error during send)
   */
  setOffline(): void {
    this.update(false);
  }

  /**
   * Check and update online status (can be called to verify state)
   */
  checkStatus(): boolean {
    this.update(net.isOnline());
    return this._isOnline;
  }

  private update(online: boolean): void {
    if (online === this._isOnline) return;
    this._isOnline = online;
    log.info(`[NetworkMonitor] ${online ? "Online" : "Offline"}`);

    // Nothing else may tell that it is back: no window can be open, or it was one
    // lost connection and the computer never went offline.
    if (online) clearInterval(this.recheck);
    else this.recheck = setInterval(() => this.checkStatus(), RECHECK_MS);

    this.emit(online ? "online" : "offline");
  }

  // Type-safe event methods
  on(event: NetworkEvent, listener: () => void): this {
    return super.on(event, listener);
  }

  off(event: NetworkEvent, listener: () => void): this {
    return super.off(event, listener);
  }

  emit(event: NetworkEvent): boolean {
    return super.emit(event);
  }
}

// Export singleton instance
export const networkMonitor = new NetworkMonitor();
