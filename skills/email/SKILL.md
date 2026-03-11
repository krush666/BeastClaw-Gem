---
name: Email Operations
description: >
  Enables BeastClaw to send operational, outreach, and report emails through
  configured SMTP. Use for drafting and sending plain text or HTML emails,
  verifying SMTP health, and delivering sub-agent artifacts by email.
---

# Skill: Email Operations

## Overview
Use this skill whenever the user asks to send, draft+send, or test email delivery.
SMTP is configured via `.env`; this skill focuses on reliable tool usage.

## When To Use
- User asks to send an email to one or more recipients
- User asks to test whether SMTP is working
- User asks to email a sub-agent run summary/artifact

## Workflow

### Step 1 - Validate Inputs
Confirm:
1. `to` is present (single email or comma-separated list)
2. `subject` is non-empty
3. At least one body format is provided (`text` or `html`)

### Step 2 - Verify SMTP (Optional but recommended first use)
Call:
```json
{ "tool": "email.verify", "args": {} }
```
If verify fails, report the exact error and stop.

### Step 3 - Send Email
Choose the smallest matching tool:
- `email.text` for plain text
- `email.html` for HTML-only
- `email.send` when both `text` and `html` are needed

Examples:
```json
{ "tool": "email.text", "args": { "to": "client@example.com", "subject": "Status Update", "body": "Run complete." } }
```

```json
{ "tool": "email.html", "args": { "to": "client@example.com", "subject": "Weekly Report", "html": "<h2>Done</h2><p>All tasks completed.</p>" } }
```

```json
{ "tool": "email.send", "args": { "to": "ops@example.com", "subject": "Deploy Notice", "text": "Deploy finished", "html": "<p><b>Deploy finished</b></p>" } }
```

### Step 4 - Artifact Delivery (Run Reports)
For sub-agent run outputs, use:
```json
{ "tool": "email.artifact", "args": { "to": "owner@example.com", "runId": "RUN_ID", "task": "TASK_TEXT", "artifact": "MARKDOWN_OR_HTML_TEXT" } }
```

## Response Format To User
After tool completion, report:
- recipient(s)
- subject
- send status (`sent` or failure reason)
- message ID when available

## Guardrails
- Do not invent recipient addresses; use user-provided addresses only.
- Do not claim delivery unless tool returned success.
- If SMTP fails, return actionable error details from tool output.
