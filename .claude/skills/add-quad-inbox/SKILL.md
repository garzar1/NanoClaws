---
name: add-quad-inbox
description: "Add async file-based task inbox for container agent to host AI communication. Use when a container agent needs to queue host-level tasks for Claude Code."
---

# Add Quad Inbox

Adds an async task handoff channel between NanoClaw container agents and Claude Code (Quad) running on the host. Container agents write natural-language task files; Claude Code reads and executes them on demand.

## What This Adds

- **`quad-inbox/` directory** in the group's workspace — where agents drop task files
- **CLAUDE.md instructions** — teaches the container agent the inbox workflow
- **`/quad-inbox` Claude Code command** — lets Quad read, execute, and clear inbox tasks

## Why This Exists (Gap Analysis)

NanoClaw has several host-communication patterns, but none fit all scenarios:

| Pattern | What it is | Gap |
|---------|-----------|-----|
| **PR #816 JSON-RPC IPC** | Structured machine commands over stdio | Synchronous, requires active container run; not for natural-language work items |
| **PR #1072 /remote-control** | Spawns a live Claude Code session on the host | Real-time only; no async queue, no persistent task list |
| **PR #1295 A2A** | HTTP endpoint for external agents to call NanoClaw | Inbound only (external → NanoClaw); not outbound (NanoClaw → host AI) |

**Quad Inbox fills the remaining gap:** asynchronous, natural-language task files written by a container agent and executed by Claude Code at the human's convenience. No real-time connection. No structured protocol. Just markdown.

## Use Cases

- Container agent finds a fix that requires host-level access (e.g., patching a systemd service, updating a host config file)
- Agent needs Claude Code to apply code changes to files outside the container mount
- Agent drafts a multi-step deployment task for later execution
- Agent wants to queue follow-up work without blocking the current conversation

## How It Works

```
Container agent          Host machine (Scott)
──────────────           ──────────────────────
Writes task.md    ──→    ~/NanoClaw/groups/<group>/quad-inbox/task.md
Tells user        ──→    "I left instructions for Quad in the inbox"
                         Scott runs: /quad-inbox in Claude Code
                  ←──    Quad reads, executes, deletes task files
```

## Implementation Steps

Run all steps automatically. Only pause when explicitly needed.

### 1. Create the Inbox Directory

Identify the group this skill is being installed for. Use `AskUserQuestion` if unclear which group.

On the host, create the inbox directory inside the group's NanoClaw folder:

```bash
GROUP_FOLDER="main"   # replace with actual group folder name
mkdir -p ~/NanoClaw/groups/${GROUP_FOLDER}/quad-inbox
echo "✓ Created quad-inbox directory"
ls ~/NanoClaw/groups/${GROUP_FOLDER}/quad-inbox/
```

### 2. Update the Group's CLAUDE.md

Read the group's CLAUDE.md at `~/NanoClaw/groups/${GROUP_FOLDER}/CLAUDE.md`.

Find a good location (e.g., after any communication section, or at the end before any identity section). Add this block:

```markdown
## Quad Inbox (Host AI Communication)

When you need Quad (Claude Code on the host) to do something you can't do from inside the container — apply host-level code changes, patch system files, run host commands — write a task file to `/workspace/group/quad-inbox/`.

**File format:**

\`\`\`
# Short descriptive title

## What needs to happen
Plain English description of the task.

## Files to modify
List the host-side paths (e.g., ~/NanoClaw/src/..., ~/.config/systemd/user/...)

## Code changes
The exact changes needed — diffs, full file contents, or clear edit instructions.

## After applying
What to restart/verify. What success looks like.
\`\`\`

**Usage:**
1. Write the file: `echo "..." > /workspace/group/quad-inbox/descriptive-name.md`
2. Tell Scott: "I left instructions for Quad in the inbox."
3. Scott runs `/quad-inbox` in Claude Code — Quad reads and executes.
4. Quad deletes the file when done.
```

### 3. Create the Claude Code Command

Create the `/quad-inbox` custom command at `.claude/commands/quad-inbox.md` in the NanoClaw project root:

```bash
mkdir -p ~/NanoClaw/.claude/commands
```

Write the following content to `~/NanoClaw/.claude/commands/quad-inbox.md`:

```markdown
# Quad Inbox

Read and execute pending tasks from all group quad-inbox directories.

## Steps

1. **Find all inbox files:**
   \`\`\`bash
   find ~/NanoClaw/groups -path "*/quad-inbox/*.md" | sort
   \`\`\`

2. **For each file found:**
   - Read the file carefully
   - Understand what needs to happen
   - Execute the instructions (edit files, run commands, etc.)
   - Verify success as described in the file
   - Delete the file when complete: `rm <path>`

3. **If no files found:** Report "Quad inbox is empty."

4. **Report back** with what was done (or skipped) for each task.

## Notes

- Execute tasks in order (alphabetical by filename within each group)
- If a task is unclear or risky, ask before executing
- Always delete completed task files to keep the inbox clean
- Files from different groups are independent — complete each fully before moving on
```

Verify the command file was created:
```bash
cat ~/NanoClaw/.claude/commands/quad-inbox.md | head -5
```

### 4. Verify the Setup

Test the full flow:

**Container side** — write a test task:
```bash
echo "# Test inbox task

## What needs to happen
Verify the quad-inbox setup is working. Just echo a success message.

## Code changes
Run: echo 'Quad inbox test successful'

## After applying
You should see 'Quad inbox test successful' in the terminal." > ~/NanoClaw/groups/${GROUP_FOLDER}/quad-inbox/test-setup.md
```

**Host side** — run `/quad-inbox` in Claude Code and confirm it reads the file and executes it. The test file should be deleted on completion.

### 5. Done

Tell the user:

> Quad Inbox is set up. When your container agent needs me to do something on the host, it writes a markdown file to `/workspace/group/quad-inbox/`. Run `/quad-inbox` here in Claude Code whenever you want me to check for and execute pending tasks.

## File Format Reference

Task files should follow this structure for best results:

```markdown
# [Action verb] [what] — e.g., "Fix shakespeare-nsp responder.js publish bug"

## What needs to happen
Plain English: what is broken, what should be done, and why.

## Files to modify
- `~/NanoClaw/groups/main/some-file.js` — brief description
- `~/.config/systemd/user/service.service` — brief description

## Code changes
Provide exact diffs or full replacement content. Be explicit.

## After applying
- What command to run to verify
- What success output looks like
- Whether a service restart is needed
```
