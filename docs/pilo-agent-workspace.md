# Pilo as one agent with skills

Proposed product direction following the December 12 feedback. This document specifies the next architecture; it does not claim that the skills migration is implemented.

Pilo owns conversations and execution. Coding, marketing, research, SEO, analytics and specialist perspectives are skills, not separate chat identities. A skill is compact operating guidance plus references and tool requirements loaded on demand. A skill cannot silently change the conversation, permissions, selected browser profile, or execution engine.

## Required identity boundaries

| Identity | Responsibility |
| --- | --- |
| `conversationId` | Immutable owner of transcript, draft, attachments, retrieved task context and artifacts |
| `runId` | One execution receipt, progress stream, cancellation and tool evidence |
| `skillId` | Guidance and required capabilities; never a destination for messages |
| `taskId` / `scheduleId` | Persistent assignment identity and existing authorization |
| browser profile | Website cookies/login state, independent of conversation and skills |

A New Chat creates a new conversation ID. A thread may load multiple skills without changing its ID. Parallel subtasks retain a parent conversation ID; results go back to that thread. Restoring an unknown run must never choose the currently open chat as a fallback. Shared durable preferences and reviewed playbooks remain separate from per-thread task memory.

## Safe migration

1. Snapshot the existing roster and transcripts before writing a migration version.
2. Register existing roles as discoverable skills; keep their instruction files and reviewed playbooks. Convert persona perspectives into explicitly labeled optional guidance.
3. Preserve every original chat as an independently identified historical conversation. Do not concatenate all old messages into Pilo's active context.
4. Preserve assignment IDs, schedules, output artifacts, grants and source links. A migration notification starts no work and grants no permission.
5. Replace bot navigation with Pilo, conversations, Tasks and Skills. Show a one-time migration notice with exact retained counts and links to history and assignments.
6. Keep a rollback snapshot. Validate reload, interrupted migration, repeats, existing active jobs and account persistence before retiring compatibility reads.

## Acceptance scenarios

- Two simultaneous threads using the same skill keep messages, artifacts, drafts and Stop separate.
- Changing a skill or opening another thread during tool execution cannot redirect the result.
- Closing a thread or hiding a skill never deletes knowledge, assignments or historical conversations.
- The agent inspects the workspace and relevant skills, executes tools, and verifies actual results before claiming completion.
- The browser's page text and fresh pixels reach the model after tool actions. A screenshot attachment is distinguished from the live account state.
- A design clone uses actual reference pixels, preserves requested composition/aspect and compares the output. An inspiration request explicitly permits changes.
- Model choice and supported reasoning effort reach the actual provider request and survive task scheduling.
- Provider-credit exhaustion is explicit. No silent model fallback, repeated paid retry or false completion.

## Verification as of December 12

The current repair establishes an independent Pilo profile, removes implicit specialist routing, keeps closed bots in storage, and refuses to attach unknown restored jobs to the selected chat. It does not yet implement the conversation-ID/skills migration above.

Installed-app evidence: Pilo completed workspace inspection, playbook retrieval, calculation and artifact creation while switching to Marketing and back. Version groups 6 / 6.1 / 6.2 / 6.3 and the single-line footer were checked in the installed app. A real reference-image edit reproduced the supplied poster layout substantially more closely than the rejected template; it is not certified pixel-identical. The first attempt changed aspect ratio, leading to source-derived resolution handling.

Subsequent paid workflow reruns and the final source-resolution image check were blocked by provider HTTP 429: no credits remaining. Those runs are failures/blocked verification, not evidence of feature success. Local regression results and exact live-run receipts are recorded separately.
