/**
 * Markdown Store — reads/writes tasks.md and shopping.md as structured data.
 * These files are the source of truth, shared across all NanoClaw channels.
 */
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

import { GROUPS_DIR } from '../config.js';

const GLOBAL_DIR = path.join(GROUPS_DIR, 'global');

// --- Types ---

export interface Task {
  id: string;
  title: string;
  completed: boolean;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  due?: string;
  assignee?: string;
  category?: string;
  completedDate?: string;
  details?: string;
}

export interface ShoppingItem {
  id: string;
  name: string;
  checked: boolean;
  addedBy?: string;
  quantity?: string;
}

export interface ShoppingList {
  store: string;
  items: ShoppingItem[];
}

// --- Task parsing ---

const TASK_HEADER_RE =
  /^## \[([ x])\] (.+?)(?:\s*\|\s*priority:\s*(\w+))?(?:\s*\|\s*due:\s*([\d-]+))?(?:\s*\|\s*for:\s*(\w+))?(?:\s*\|\s*category:\s*(\w+))?(?:\s*\|\s*completed:\s*([\d-]+))?$/;

function parseTaskLine(
  line: string,
  details: string,
): Task | null {
  const match = line.match(TASK_HEADER_RE);
  if (!match) return null;

  const [, check, title, priority, due, assignee, category, completedDate] =
    match;
  return {
    id: randomUUID().slice(0, 8),
    title: title.trim(),
    completed: check === 'x',
    priority: (priority as Task['priority']) || 'medium',
    due,
    assignee,
    category,
    completedDate,
    details: details.trim() || undefined,
  };
}

function taskToMarkdown(task: Task): string {
  const check = task.completed ? 'x' : ' ';
  let line = `## [${check}] ${task.title}`;
  if (task.priority) line += ` | priority: ${task.priority}`;
  if (task.due) line += ` | due: ${task.due}`;
  if (task.assignee) line += ` | for: ${task.assignee}`;
  if (task.category) line += ` | category: ${task.category}`;
  if (task.completedDate) line += ` | completed: ${task.completedDate}`;
  if (task.details) line += `\n${task.details}`;
  return line;
}

export function readTasks(): { active: Task[]; completed: Task[] } {
  const filePath = path.join(GLOBAL_DIR, 'tasks.md');
  if (!fs.existsSync(filePath)) return { active: [], completed: [] };

  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');

  const active: Task[] = [];
  const completed: Task[] = [];
  let section: 'active' | 'completed' | 'none' = 'none';
  let currentDetails = '';
  let currentLine = '';

  const flush = () => {
    if (currentLine) {
      const task = parseTaskLine(currentLine, currentDetails);
      if (task) {
        if (section === 'completed' || task.completed) {
          completed.push(task);
        } else {
          active.push(task);
        }
      }
    }
    currentLine = '';
    currentDetails = '';
  };

  for (const line of lines) {
    if (line.startsWith('## Active')) {
      flush();
      section = 'active';
      continue;
    }
    if (line.startsWith('## Completed')) {
      flush();
      section = 'completed';
      continue;
    }
    if (line.startsWith('## [')) {
      flush();
      currentLine = line;
      continue;
    }
    if (currentLine && line.trim() && !line.startsWith('#') && !line.startsWith('<!--')) {
      currentDetails += line + '\n';
    }
  }
  flush();

  return { active, completed };
}

export function writeTasks(active: Task[], completed: Task[]): void {
  const filePath = path.join(GLOBAL_DIR, 'tasks.md');
  fs.mkdirSync(GLOBAL_DIR, { recursive: true });

  const parts = ['# Tasks\n'];

  parts.push('## Active\n');
  if (active.length === 0) {
    parts.push('_No active tasks yet._\n');
  } else {
    for (const task of active) {
      parts.push(taskToMarkdown(task) + '\n');
    }
  }

  parts.push('## Completed\n');
  if (completed.length === 0) {
    parts.push('_None yet._\n');
  } else {
    for (const task of completed) {
      parts.push(taskToMarkdown(task) + '\n');
    }
  }

  fs.writeFileSync(filePath, parts.join('\n'), 'utf-8');
}

export function addTask(input: Omit<Task, 'id' | 'completed'>): Task {
  const { active, completed } = readTasks();
  const task: Task = {
    id: randomUUID().slice(0, 8),
    completed: false,
    ...input,
  };
  active.push(task);
  writeTasks(active, completed);
  return task;
}

export function completeTask(title: string): Task | null {
  const { active, completed } = readTasks();
  const idx = active.findIndex(
    (t) => t.title.toLowerCase() === title.toLowerCase(),
  );
  if (idx === -1) return null;

  const task = active.splice(idx, 1)[0];
  task.completed = true;
  task.completedDate = new Date().toISOString().split('T')[0];
  completed.unshift(task);
  writeTasks(active, completed);
  return task;
}

export function deleteTask(title: string): boolean {
  const { active, completed } = readTasks();
  const idxA = active.findIndex(
    (t) => t.title.toLowerCase() === title.toLowerCase(),
  );
  if (idxA !== -1) {
    active.splice(idxA, 1);
    writeTasks(active, completed);
    return true;
  }
  const idxC = completed.findIndex(
    (t) => t.title.toLowerCase() === title.toLowerCase(),
  );
  if (idxC !== -1) {
    completed.splice(idxC, 1);
    writeTasks(active, completed);
    return true;
  }
  return false;
}

// --- Shopping list parsing ---

const SHOPPING_ITEM_RE =
  /^- \[([ x])\] (.+?)(?:\s*\((.+?)\))?(?:\s*—\s*added by\s+(.+))?$/;

export function readShoppingLists(): ShoppingList[] {
  const filePath = path.join(GLOBAL_DIR, 'shopping.md');
  if (!fs.existsSync(filePath)) return [];

  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');

  const lists: ShoppingList[] = [];
  let currentStore = '';

  for (const line of lines) {
    const storeMatch = line.match(/^## (.+?)(?:\s*\(.+\))?$/);
    if (storeMatch && !line.startsWith('## Shopping')) {
      currentStore = storeMatch[1].trim();
      lists.push({ store: currentStore, items: [] });
      continue;
    }

    if (!currentStore) continue;

    const itemMatch = line.match(SHOPPING_ITEM_RE);
    if (itemMatch) {
      const [, check, name, quantity, addedBy] = itemMatch;
      const list = lists[lists.length - 1];
      list.items.push({
        id: randomUUID().slice(0, 8),
        name: name.trim(),
        checked: check === 'x',
        quantity,
        addedBy: addedBy?.trim(),
      });
    }
  }

  return lists;
}

function shoppingItemToMarkdown(item: ShoppingItem): string {
  const check = item.checked ? 'x' : ' ';
  let line = `- [${check}] ${item.name}`;
  if (item.quantity) line += ` (${item.quantity})`;
  if (item.addedBy) line += ` — added by ${item.addedBy}`;
  return line;
}

export function writeShoppingLists(lists: ShoppingList[]): void {
  const filePath = path.join(GLOBAL_DIR, 'shopping.md');
  fs.mkdirSync(GLOBAL_DIR, { recursive: true });

  const parts = ['# Shopping Lists\n'];

  for (const list of lists) {
    parts.push(`## ${list.store}\n`);
    if (list.items.length === 0) {
      parts.push('_Empty._\n');
    } else {
      for (const item of list.items) {
        parts.push(shoppingItemToMarkdown(item));
      }
      parts.push('');
    }
  }

  fs.writeFileSync(filePath, parts.join('\n'), 'utf-8');
}

export function addShoppingItem(
  store: string,
  item: Omit<ShoppingItem, 'id' | 'checked'>,
): ShoppingItem {
  const lists = readShoppingLists();
  let list = lists.find(
    (l) => l.store.toLowerCase() === store.toLowerCase(),
  );
  if (!list) {
    list = { store, items: [] };
    lists.push(list);
  }
  const newItem: ShoppingItem = {
    id: randomUUID().slice(0, 8),
    checked: false,
    ...item,
  };
  list.items.push(newItem);
  writeShoppingLists(lists);
  return newItem;
}

export function toggleShoppingItem(
  store: string,
  itemName: string,
): ShoppingItem | null {
  const lists = readShoppingLists();
  const list = lists.find(
    (l) => l.store.toLowerCase() === store.toLowerCase(),
  );
  if (!list) return null;

  const item = list.items.find(
    (i) => i.name.toLowerCase() === itemName.toLowerCase(),
  );
  if (!item) return null;

  item.checked = !item.checked;
  writeShoppingLists(lists);
  return item;
}

export function deleteShoppingItem(
  store: string,
  itemName: string,
): boolean {
  const lists = readShoppingLists();
  const list = lists.find(
    (l) => l.store.toLowerCase() === store.toLowerCase(),
  );
  if (!list) return false;

  const idx = list.items.findIndex(
    (i) => i.name.toLowerCase() === itemName.toLowerCase(),
  );
  if (idx === -1) return false;

  list.items.splice(idx, 1);
  writeShoppingLists(lists);
  return true;
}

// --- Family context ---

export function readFamily(): string {
  const filePath = path.join(GLOBAL_DIR, 'family.md');
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf-8');
}
