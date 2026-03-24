#!/usr/bin/env npx tsx
/**
 * Send a message to any registered NanoClaw group via IPC.
 *
 * Usage:
 *   npx tsx scripts/notify.ts "Hello from the build system!"
 *   npx tsx scripts/notify.ts --group milka "Task complete!"
 *   npx tsx scripts/notify.ts --group lbl "Draft ready for review"
 *   npx tsx scripts/notify.ts --jid "120363424379620414@g.us" "Direct JID message"
 *   npx tsx scripts/notify.ts --slack "Deployed to prod"
 *
 * The message is written to the main group's IPC directory and picked up
 * by the running NanoClaw service, which routes it through WhatsApp/Slack.
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';

const PROJECT_DIR = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(PROJECT_DIR, 'data');
const IPC_DIR = path.join(DATA_DIR, 'ipc');
const DB_PATH = path.join(PROJECT_DIR, 'store', 'messages.db');

// Parse args
const args = process.argv.slice(2);
let targetGroup = 'milka'; // default
let targetJid: string | null = null;
let useSlack = false;

while (args.length > 0 && args[0].startsWith('--')) {
  const flag = args.shift()!;
  if (flag === '--group' && args.length > 0) {
    targetGroup = args.shift()!;
  } else if (flag === '--jid' && args.length > 0) {
    targetJid = args.shift()!;
  } else if (flag === '--slack') {
    useSlack = true;
  } else {
    console.error(`Unknown flag: ${flag}`);
    process.exit(1);
  }
}

const message = args.join(' ');
if (!message) {
  console.error('Usage: npx tsx scripts/notify.ts [--group name | --jid JID | --slack] "message"');
  process.exit(1);
}

// Find the main group folder (needed for IPC auth — main can send to any JID)
const db = new Database(DB_PATH, { readonly: true });
const groups = db.prepare('SELECT * FROM registered_groups').all() as any[];
db.close();

const mainGroup = groups.find((g) => g.is_main);
if (!mainGroup) {
  console.error('No main group registered. Run setup first.');
  process.exit(1);
}

// Resolve target JID
if (!targetJid) {
  if (useSlack) {
    const slackGroup = groups.find(
      (g) => g.jid.startsWith('slack:'),
    );
    if (!slackGroup) {
      console.error('No Slack channel registered.');
      process.exit(1);
    }
    targetJid = slackGroup.jid;
  } else {
    // Find by group name (fuzzy match on folder or name)
    const match = groups.find(
      (g) =>
        g.folder.includes(targetGroup.toLowerCase()) ||
        g.name?.toLowerCase().includes(targetGroup.toLowerCase()),
    );
    if (!match) {
      console.error(`No group matching "${targetGroup}". Available:`);
      for (const g of groups) {
        console.error(`  ${g.folder} (${g.name}) — ${g.jid}`);
      }
      process.exit(1);
    }
    targetJid = match.jid;
  }
}

// Write IPC message file
const ipcMessagesDir = path.join(IPC_DIR, mainGroup.folder, 'messages');
fs.mkdirSync(ipcMessagesDir, { recursive: true });

const ipcMessage = {
  type: 'message',
  chatJid: targetJid,
  text: message,
  timestamp: new Date().toISOString(),
};

const filename = `notify-${randomUUID().slice(0, 8)}.json`;
const filePath = path.join(ipcMessagesDir, filename);
fs.writeFileSync(filePath, JSON.stringify(ipcMessage));

console.log(`✓ Message queued → ${targetJid}`);
console.log(`  "${message}"`);
