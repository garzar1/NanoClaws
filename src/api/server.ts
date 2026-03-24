/**
 * NanoClaw API Server — REST + WebSocket for the Milka mobile app.
 *
 * Endpoints:
 *   POST /api/chat              — Send message to agent, get response
 *   GET  /api/tasks             — List tasks
 *   POST /api/tasks             — Create task
 *   PATCH /api/tasks/:title     — Update task (complete, edit)
 *   DELETE /api/tasks/:title    — Delete task
 *   GET  /api/shopping          — List shopping lists
 *   POST /api/shopping/:store   — Add item to store list
 *   PATCH /api/shopping/:store/:item — Toggle item
 *   DELETE /api/shopping/:store/:item — Delete item
 *   GET  /api/family            — Get family context
 *   POST /api/geofence          — Report geofence event
 *   POST /api/push/register     — Register push token
 *   POST /api/push/send         — Send push notification (internal)
 *   WS   /ws                    — WebSocket for streaming chat
 */
import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

import { logger } from '../logger.js';
import { getApiChannel } from '../channels/api.js';
import {
  readTasks,
  addTask,
  completeTask,
  deleteTask,
  readShoppingLists,
  addShoppingItem,
  toggleShoppingItem,
  deleteShoppingItem,
  readFamily,
} from './markdown-store.js';

const API_PORT = parseInt(process.env.API_PORT || '3100', 10);
const API_TOKEN = process.env.API_TOKEN || '';

// --- Auth middleware ---

function authMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  // If no API_TOKEN configured, allow all requests (dev mode)
  if (!API_TOKEN) {
    next();
    return;
  }

  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${API_TOKEN}`) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

// --- Push token storage (in-memory for now, persisted to file) ---

import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '../config.js';

const PUSH_TOKENS_FILE = path.join(DATA_DIR, 'push-tokens.json');

interface PushToken {
  token: string;
  platform: 'ios' | 'android' | 'web';
  registeredAt: string;
}

function loadPushTokens(): PushToken[] {
  try {
    if (fs.existsSync(PUSH_TOKENS_FILE)) {
      return JSON.parse(fs.readFileSync(PUSH_TOKENS_FILE, 'utf-8'));
    }
  } catch {
    // ignore
  }
  return [];
}

function savePushTokens(tokens: PushToken[]): void {
  fs.mkdirSync(path.dirname(PUSH_TOKENS_FILE), { recursive: true });
  fs.writeFileSync(PUSH_TOKENS_FILE, JSON.stringify(tokens, null, 2));
}

// --- Geofence event log ---

const GEOFENCE_LOG_FILE = path.join(DATA_DIR, 'geofence-events.json');

interface GeofenceEvent {
  locationName: string;
  eventType: 'enter' | 'exit';
  latitude: number;
  longitude: number;
  timestamp: string;
}

function logGeofenceEvent(event: GeofenceEvent): void {
  let events: GeofenceEvent[] = [];
  try {
    if (fs.existsSync(GEOFENCE_LOG_FILE)) {
      events = JSON.parse(fs.readFileSync(GEOFENCE_LOG_FILE, 'utf-8'));
    }
  } catch {
    // ignore
  }
  events.push(event);
  // Keep last 500 events
  if (events.length > 500) events = events.slice(-500);
  fs.mkdirSync(path.dirname(GEOFENCE_LOG_FILE), { recursive: true });
  fs.writeFileSync(GEOFENCE_LOG_FILE, JSON.stringify(events, null, 2));
}

// --- Build Express app ---

function buildApp(): express.Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);

  // --- Chat ---

  app.post('/api/chat', async (req, res) => {
    const { message, sender, groupFolder } = req.body;
    if (!message) {
      res.status(400).json({ error: 'message is required' });
      return;
    }

    const channel = getApiChannel();
    if (!channel) {
      res.status(503).json({ error: 'API channel not connected' });
      return;
    }

    // Default to main group's API JID
    const jid = groupFolder ? `api:${groupFolder}` : 'api:main';
    const senderName = sender || 'App User';

    try {
      const response = await channel.deliverMessage(jid, senderName, message);
      res.json({ response });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ err: errMsg }, 'Chat API error');
      res.status(504).json({ error: errMsg });
    }
  });

  // --- Tasks ---

  app.get('/api/tasks', (_req, res) => {
    const tasks = readTasks();
    res.json(tasks);
  });

  app.post('/api/tasks', (req, res) => {
    const { title, priority, due, assignee, category, details } = req.body;
    if (!title) {
      res.status(400).json({ error: 'title is required' });
      return;
    }
    const task = addTask({
      title,
      priority: priority || 'medium',
      due,
      assignee,
      category,
      details,
    });
    res.status(201).json(task);
  });

  app.patch('/api/tasks/:title', (req, res) => {
    const { title } = req.params;
    const { action } = req.body;

    if (action === 'complete') {
      const task = completeTask(decodeURIComponent(title));
      if (!task) {
        res.status(404).json({ error: 'Task not found' });
        return;
      }
      res.json(task);
    } else {
      res.status(400).json({ error: 'Unsupported action. Use: complete' });
    }
  });

  app.delete('/api/tasks/:title', (req, res) => {
    const { title } = req.params;
    const deleted = deleteTask(decodeURIComponent(title));
    if (!deleted) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Shopping ---

  app.get('/api/shopping', (_req, res) => {
    const lists = readShoppingLists();
    res.json(lists);
  });

  app.post('/api/shopping/:store', (req, res) => {
    const { store } = req.params;
    const { name, quantity, addedBy } = req.body;
    if (!name) {
      res.status(400).json({ error: 'name is required' });
      return;
    }
    const item = addShoppingItem(decodeURIComponent(store), {
      name,
      quantity,
      addedBy,
    });
    res.status(201).json(item);
  });

  app.patch('/api/shopping/:store/:item', (req, res) => {
    const { store, item: itemName } = req.params;
    const toggled = toggleShoppingItem(
      decodeURIComponent(store),
      decodeURIComponent(itemName),
    );
    if (!toggled) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    res.json(toggled);
  });

  app.delete('/api/shopping/:store/:item', (req, res) => {
    const { store, item: itemName } = req.params;
    const deleted = deleteShoppingItem(
      decodeURIComponent(store),
      decodeURIComponent(itemName),
    );
    if (!deleted) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Family ---

  app.get('/api/family', (_req, res) => {
    const family = readFamily();
    res.json({ content: family });
  });

  // --- Geofence ---

  app.post('/api/geofence', (req, res) => {
    const { locationName, eventType, latitude, longitude } = req.body;
    if (!locationName || !eventType) {
      res.status(400).json({ error: 'locationName and eventType are required' });
      return;
    }

    const event: GeofenceEvent = {
      locationName,
      eventType,
      latitude,
      longitude,
      timestamp: new Date().toISOString(),
    };

    logGeofenceEvent(event);

    // If entering a location, trigger the agent to check for location-based tasks
    if (eventType === 'enter') {
      const channel = getApiChannel();
      if (channel) {
        const jid = 'api:main';
        const prompt = `[Geofence: entered "${locationName}"]\nThe user just arrived at ${locationName}. Check /workspace/global/tasks.md and /workspace/global/shopping.md for any items related to this location. If there's a shopping list for a nearby store, remind them. If there are location-based tasks, notify them.`;
        channel
          .deliverMessage(jid, 'System', prompt)
          .then((response) => {
            logger.info(
              { location: locationName },
              'Geofence trigger processed',
            );
          })
          .catch((err) => {
            logger.warn({ err, location: locationName }, 'Geofence trigger failed');
          });
      }
    }

    res.json({ received: true, event });
  });

  // --- Push notifications ---

  app.post('/api/push/register', (req, res) => {
    const { token, platform } = req.body;
    if (!token || !platform) {
      res.status(400).json({ error: 'token and platform are required' });
      return;
    }

    const tokens = loadPushTokens();
    const existing = tokens.find((t) => t.token === token);
    if (!existing) {
      tokens.push({
        token,
        platform,
        registeredAt: new Date().toISOString(),
      });
      savePushTokens(tokens);
    }
    res.json({ registered: true });
  });

  app.delete('/api/push/register', (req, res) => {
    const { token } = req.body;
    if (!token) {
      res.status(400).json({ error: 'token is required' });
      return;
    }

    const tokens = loadPushTokens();
    const filtered = tokens.filter((t) => t.token !== token);
    savePushTokens(filtered);
    res.json({ removed: true });
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  return app;
}

// --- WebSocket handler ---

function setupWebSocket(server: http.Server): void {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket, req) => {
    // Authenticate WebSocket
    if (API_TOKEN) {
      const url = new URL(req.url || '', `http://${req.headers.host}`);
      const token = url.searchParams.get('token');
      if (token !== API_TOKEN) {
        ws.close(4001, 'Unauthorized');
        return;
      }
    }

    const jid = 'api:main';
    const channel = getApiChannel();

    if (!channel) {
      ws.close(4003, 'API channel not connected');
      return;
    }

    channel.startBuffering(jid);
    logger.info('WebSocket client connected');

    // Poll for agent responses and send to WebSocket
    const pollInterval = setInterval(() => {
      const messages = channel.flushBuffer(jid);
      for (const msg of messages) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'message', text: msg }));
        }
      }
    }, 500);

    ws.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString());
        if (parsed.type === 'message' && parsed.text) {
          const sender = parsed.sender || 'App User';
          channel.deliverMessage(jid, sender, parsed.text).catch((err) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'error',
                  error: err instanceof Error ? err.message : String(err),
                }),
              );
            }
          });
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.on('close', () => {
      clearInterval(pollInterval);
      channel.stopBuffering(jid);
      logger.info('WebSocket client disconnected');
    });
  });
}

// --- Start server ---

let serverInstance: http.Server | null = null;

export function startApiServer(): void {
  if (serverInstance) return;

  const app = buildApp();
  serverInstance = http.createServer(app);
  setupWebSocket(serverInstance);

  serverInstance.listen(API_PORT, () => {
    logger.info({ port: API_PORT }, 'API server started');
  });
}

export function stopApiServer(): void {
  if (serverInstance) {
    serverInstance.close();
    serverInstance = null;
  }
}
