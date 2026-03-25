---
name: add-model-routing
description: Add automatic model routing to NanoClaw — classifies messages and picks the right model (Haiku for quick tasks, Opus for deep work). Reduces latency and cost for simple interactions while keeping full agent capabilities for complex ones.
---

# Add Model Routing

Adds intelligent model routing to NanoClaw. Messages are automatically classified and routed to the appropriate Claude model:

- **Haiku** (fast, lightweight) — shopping list CRUD, task management, simple questions, greetings
- **Opus** (full agent) — research, email drafting, multi-step work, web browsing, complex reasoning

All models run through the same container pipeline with the same tools. The only difference is which model the Agent SDK uses.

## Phase 1: Apply Code Changes

### Merge the skill branch

```bash
git remote add model-routing https://github.com/qwibitai/nanoclaw-model-routing.git 2>/dev/null || true
git fetch model-routing main
git merge model-routing/main
```

This merges in:
- `src/model-router.ts` — message classification with layered heuristics
- Updated `src/container-runner.ts` — `model` and `effort` fields in ContainerInput
- Updated `container/agent-runner/src/index.ts` — passes model/effort to Agent SDK `query()`
- Updated `src/index.ts` — router integration in `processGroupMessages()`

### Install and build

```bash
npm install && npm run build
```

### Restart

```bash
# macOS
launchctl kickstart -k gui/$(id -u)/com.nanoclaw

# Linux
systemctl --user restart nanoclaw
```

## How It Works

### Classification Layers (evaluated top-to-bottom)

1. **User override** — prefix message with `!lite` or `!fast` to force Haiku, `!deep` or `!agent` to force Opus
2. **Agent patterns** — messages matching research, email, web, drafting → Opus
3. **Lite patterns** — messages matching CRUD, lists, reminders, greetings → Haiku
4. **Default** — unclassified messages → Opus (conservative)

### What Changes for the User

- Simple messages ("add milk to the list", "what are my tasks?") get faster responses
- Complex messages ("research wallpaper brands", "draft an email to...") use the full Opus agent
- No configuration needed — works out of the box
- Users can force a model with `!lite` or `!deep` prefixes

### Ack Messages

The "On it!" acknowledgment message is skipped for lite-routed messages since Haiku responds fast enough to not need it.

## Configuration

No configuration required. The router uses your existing Claude subscription (Max gives access to Haiku, Sonnet, and Opus).

Optional per-group model default can be set in the database:
```sql
UPDATE registered_groups SET default_model = 'haiku' WHERE folder = 'whatsapp_milka';
```

## Logs

Routing decisions are logged:
```
INFO Processing messages (lite) model=haiku effort=low reason=heuristic pattern=add_shopping
INFO Processing messages model=default effort=high reason=default
```

## Extending the Heuristics

Edit `src/model-router.ts` to add patterns:

```typescript
// In LITE_PATTERNS array:
{ pattern: /^(set|change)\s+timer/i, label: 'timer' },

// In AGENT_PATTERNS array:
{ pattern: /\b(spreadsheet|csv|data analysis)\b/i, label: 'data_work' },
```

## Troubleshooting

**Haiku gives poor responses for complex tasks:** The router defaults to Opus for unclassified messages. If Haiku is being selected incorrectly, check logs for the matched pattern and adjust heuristics.

**Model override not working:** Ensure the `!lite` or `!deep` prefix is at the very start of the message (before the trigger word in groups that require triggers).

**No difference in response time:** The container still needs to start. Model routing reduces inference time, not container startup. The biggest speedup is on follow-up messages in an active container session.
