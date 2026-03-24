/**
 * API Channel — exposes NanoClaw as an HTTP/WebSocket server for the Milka mobile app.
 * Messages from the app route through the standard NanoClaw agent pipeline.
 */
import { randomUUID } from 'crypto';

import { logger } from '../logger.js';
import { Channel, OnInboundMessage, OnChatMetadata, RegisteredGroup } from '../types.js';
import { registerChannel, ChannelOpts } from './registry.js';

// Pending response callbacks: when the agent sends a response, resolve the waiting HTTP request
type ResponseCallback = (text: string) => void;

export class ApiChannel implements Channel {
  name = 'api';

  private opts: {
    onMessage: OnInboundMessage;
    onChatMetadata: OnChatMetadata;
    registeredGroups: () => Record<string, RegisteredGroup>;
  };
  private connected = false;

  // Map of chatJid → array of pending response callbacks
  private responseCallbacks = new Map<string, ResponseCallback[]>();

  // Map of chatJid → array of accumulated messages (for WebSocket streaming)
  private messageBuffers = new Map<string, string[]>();

  constructor(opts: {
    onMessage: OnInboundMessage;
    onChatMetadata: OnChatMetadata;
    registeredGroups: () => Record<string, RegisteredGroup>;
  }) {
    this.opts = opts;
  }

  async connect(): Promise<void> {
    this.connected = true;
    logger.info('API channel ready');
  }

  async sendMessage(jid: string, text: string): Promise<void> {
    // When the agent responds, deliver it to any waiting HTTP request
    const callbacks = this.responseCallbacks.get(jid);
    if (callbacks && callbacks.length > 0) {
      const cb = callbacks.shift()!;
      cb(text);
      if (callbacks.length === 0) this.responseCallbacks.delete(jid);
    }

    // Also buffer for WebSocket clients
    const buffer = this.messageBuffers.get(jid);
    if (buffer) {
      buffer.push(text);
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  ownsJid(jid: string): boolean {
    return jid.startsWith('api:');
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.responseCallbacks.clear();
    this.messageBuffers.clear();
    logger.info('API channel disconnected');
  }

  // --- Methods called by the API server ---

  /**
   * Deliver a message from the mobile app into the NanoClaw pipeline.
   * Returns a promise that resolves when the agent responds.
   */
  deliverMessage(
    jid: string,
    senderName: string,
    text: string,
    timeout = 120000,
  ): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        // Remove callback on timeout
        const cbs = this.responseCallbacks.get(jid);
        if (cbs) {
          const idx = cbs.indexOf(cb);
          if (idx !== -1) cbs.splice(idx, 1);
        }
        reject(new Error('Agent response timeout'));
      }, timeout);

      const cb: ResponseCallback = (response: string) => {
        clearTimeout(timer);
        resolve(response);
      };

      if (!this.responseCallbacks.has(jid)) {
        this.responseCallbacks.set(jid, []);
      }
      this.responseCallbacks.get(jid)!.push(cb);

      // Deliver the message through the standard pipeline
      const message = {
        id: randomUUID(),
        chat_jid: jid,
        sender: senderName,
        sender_name: senderName,
        content: text,
        timestamp: new Date().toISOString(),
        is_from_me: false,
      };

      this.opts.onMessage(jid, message);
    });
  }

  /**
   * Start buffering messages for a WebSocket client.
   */
  startBuffering(jid: string): void {
    this.messageBuffers.set(jid, []);
  }

  /**
   * Get and clear buffered messages.
   */
  flushBuffer(jid: string): string[] {
    const buffer = this.messageBuffers.get(jid) || [];
    this.messageBuffers.set(jid, []);
    return buffer;
  }

  /**
   * Stop buffering for a client.
   */
  stopBuffering(jid: string): void {
    this.messageBuffers.delete(jid);
  }
}

// Singleton for the API server to access
let apiChannelInstance: ApiChannel | null = null;

export function getApiChannel(): ApiChannel | null {
  return apiChannelInstance;
}

registerChannel('api', (opts: ChannelOpts) => {
  const channel = new ApiChannel(opts);
  apiChannelInstance = channel;
  return channel;
});
