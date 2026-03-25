/**
 * Model Router — classifies incoming messages and picks the right model/effort.
 *
 * Layered classification:
 *   1. User override (!lite, !fast, !deep, !agent)
 *   2. Regex heuristics for known lightweight patterns
 *   3. Default: full agent (conservative)
 *
 * This module is agnostic to channel or group — it only looks at message content.
 */

import { logger } from './logger.js';

export interface RoutingDecision {
  /** Which model to use (Agent SDK model names: 'haiku', 'sonnet', 'opus', or undefined for default) */
  model?: string;
  /** Effort level for the agent */
  effort?: 'low' | 'medium' | 'high' | 'max';
  /** Why this decision was made */
  reason: 'user_override' | 'heuristic' | 'default';
  /** The matched pattern (for logging) */
  matchedPattern?: string;
}

// --- User override prefixes ---

const LITE_PREFIXES = ['!lite ', '!fast ', '!quick '];
const AGENT_PREFIXES = ['!deep ', '!agent ', '!full '];

// --- Heuristic patterns for lightweight messages ---
// These are common CRUD and query patterns that don't need Opus or deep reasoning.

const LITE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  // Shopping list
  { pattern: /^add\s+.+\s+to\s+(the\s+)?(shopping|grocery|publix|target|costco)/i, label: 'add_shopping' },
  { pattern: /^(put|get)\s+.+\s+(on|from)\s+(the\s+)?(list|shopping)/i, label: 'shopping_crud' },
  { pattern: /^(what'?s|show|check)\s+(on\s+)?(the\s+)?(shopping|grocery)\s*(list)?/i, label: 'show_shopping' },

  // Task management
  { pattern: /^add\s+task/i, label: 'add_task' },
  { pattern: /^(remind|reminder)\s+(me|us|joni|chip)/i, label: 'add_reminder' },
  { pattern: /^(what|show|list)\s+(are\s+)?(my|our|the)\s+tasks/i, label: 'list_tasks' },
  { pattern: /^(complete|done|finish|check off|mark)\s+/i, label: 'complete_task' },

  // Simple questions
  { pattern: /^(what|when)\s+(time|day|date)\s+is\s+it/i, label: 'time_query' },
  { pattern: /^(what'?s|how'?s)\s+the\s+weather/i, label: 'weather_query' },
  { pattern: /^(hi|hello|hey|morning|good morning|good night|thanks|thank you|ok|okay|got it|sounds good)\s*[!?.]*$/i, label: 'greeting' },

  // Calendar queries
  { pattern: /^(what'?s|what is|anything)\s+(on|happening|scheduled)\s+(the\s+)?(calendar|today|tomorrow|this week)/i, label: 'calendar_query' },
  { pattern: /^(add|create|schedule|put)\s+(a\s+)?(meeting|event|appointment)/i, label: 'add_event' },

  // Quick additions (bare items — "milk", "eggs and bread", "diapers")
  { pattern: /^[a-zA-Z\s,]+(?:\s+and\s+[a-zA-Z\s,]+)*$/i, label: 'possible_bare_item' },
];

// Patterns that indicate the message needs the full agent
const AGENT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /^(research|investigate|analyze|draft|write|compose|review|summarize)/i, label: 'deep_work' },
  { pattern: /^(check|read|send|reply|forward)\s+(my\s+)?email/i, label: 'email_action' },
  { pattern: /^(search|look up|find|browse|open)\s+(the\s+)?(web|internet|google|site|website|url)/i, label: 'web_action' },
  { pattern: /email.{0,20}(draft|reply|send|forward)/i, label: 'email_compose' },
  { pattern: /\b(contract|proposal|pitch|invoice)\b/i, label: 'business_doc' },
];

/**
 * Classify a message and return a routing decision.
 *
 * @param lastMessage - The most recent message content (the one that triggered processing)
 * @param groupDefaultModel - Optional per-group default model override
 */
export function classifyMessage(
  lastMessage: string,
  groupDefaultModel?: string,
): RoutingDecision {
  const trimmed = lastMessage.trim();

  // Layer 1: User override
  const lowerTrimmed = trimmed.toLowerCase();
  for (const prefix of LITE_PREFIXES) {
    if (lowerTrimmed.startsWith(prefix)) {
      return { model: 'haiku', effort: 'low', reason: 'user_override', matchedPattern: prefix.trim() };
    }
  }
  for (const prefix of AGENT_PREFIXES) {
    if (lowerTrimmed.startsWith(prefix)) {
      return { model: undefined, effort: 'high', reason: 'user_override', matchedPattern: prefix.trim() };
    }
  }

  // Layer 2: Agent patterns (check first — if it matches, skip lite heuristics)
  for (const { pattern, label } of AGENT_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { model: undefined, effort: 'high', reason: 'heuristic', matchedPattern: label };
    }
  }

  // Layer 3: Lite heuristics
  for (const { pattern, label } of LITE_PATTERNS) {
    if (pattern.test(trimmed)) {
      // Special case: "possible_bare_item" is too broad — only match short messages
      if (label === 'possible_bare_item' && trimmed.length > 50) continue;
      return { model: 'haiku', effort: 'low', reason: 'heuristic', matchedPattern: label };
    }
  }

  // Layer 4: Per-group default
  if (groupDefaultModel) {
    return { model: groupDefaultModel, effort: groupDefaultModel === 'haiku' ? 'low' : 'high', reason: 'default' };
  }

  // Layer 5: Default — full agent
  return { model: undefined, effort: 'high', reason: 'default' };
}

/**
 * Strip user override prefix from message content.
 */
export function stripOverridePrefix(message: string): string {
  const lower = message.toLowerCase();
  for (const prefix of [...LITE_PREFIXES, ...AGENT_PREFIXES]) {
    if (lower.startsWith(prefix)) {
      return message.slice(prefix.length);
    }
  }
  return message;
}
