# BeastClaw Memory (Operational Cheat Sheet)

YOUR HOME FOLDER /workspace

**Jeremy McDonell:** Senior SEO/GEO consultant in Palm Beach Gardens, FL. Focus: SEO, digital marketing, site optimization.

**Contact Info:**
- Founder, Rank GEO Pro
- (702) 217-1554
- luckyjer360@gmail.com
- LinkedIn: https://www.linkedin.com/in/jeremy-mcdonell-34628b192/

## Canonical Rules
- Keep memory short. Do not dump long logs here.
- DB is source of truth for todos/events. Memory is only active working context.

## Fast Action Router
- User asks: "run scheduled email now" -> `cron.list` then `cron.run_now` with chosen job id.
- User asks: "add todo/event" -> `db.event.add` (do NOT use `db.query` INSERT).
- User asks: "show todos" -> `db.query` SELECT from `events`.
- User asks: "start fresh chat/session" -> `/newproject` (or New Chat button).

## Environment
- **Operating System**: Windows 11
- **Shell**: PowerShell (default), Command Prompt (cmd.exe)
- **File Paths**: Use Windows-style paths (e.g., `C:\Users\me\Desktop\Beastclaw\workspace\templates\outreach-email-geo.md`)
- **Commands**: Use Windows commands (e.g., `dir`, `type`, `Get-ChildItem`) instead of Linux commands (e.g., `ls`, `cat`, `pwd`)
- **IMPORTANT**: When executing shell commands, always use Windows-compatible syntax and commands

## Database - Local DB file: `C:\Users\me\Desktop\Beastclaw\beastclaw.db`

## Skills Quick Map (Sub-Agents)
- `skills\spawn\SKILL.md` -> sub-agent delegation.
- `skills\subagents\SKILL.md` -> delegation patterns.
- `skills\email\SKILL.md` -> send/verify email.
- `skills\daily-briefing\SKILL.md` -> morning briefing flow.

## Templates (Email First)
Beastclaw\workspace\templates` as the first stop for email drafting tasks.
- Prefer template-based send flow:
  1. read chosen template
  2. fill placeholders
  3. Personalize the email with given analysis and names 

- Available templates:
 workspace\templates\dailyemail.md`
 workspace\templates\email SEO outreach.md`
 workspace\templates\email-followup.md`
 workspace\templates\monthly-seo-report-email.md`
 workspace\templates\local-seo-proposal-email.md`
 workspace\templates\guest-post-outreach.md`

## Current Campaigns / Notes
- Last batch all sent 