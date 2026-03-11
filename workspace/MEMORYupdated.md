# 🧠 MEMORY.md - Long-Term Memory

**Jeremy McDonell:** Senior SEO at Rank Boost Pro. Technical background includes Harvard CS50 coursework via edX (Python/Web Architecture). Focus: SEO, digital marketing, site optimization.

## Contacts
- **ecswestllc@gmail.com** — Main work email (for client comms, outreach)
- **luckyjer360@gmail.com** — Personal email
- **jeremy@rankgeo.pro** — New website email for SEO/GEO services

## Domains & Sites
- **rankgeo.pro** — New site for SEO/GEO services (using Resend API for email)
- **eonlinenotary.com** — Existing site (one of 3 owned)

## Local Calendar (Daily Check)
- `/home/krush/Documents/calendar_data.json` — Stores reminders and goals
- `/home/krush/Documents/calendar_app.py` — Calendar management app
- **Check daily** — this is where we store work and tasks together

## Current Reminders
- **2026-02-28:** Send GEO outreach emails to 4 Palm Beach electrical companies (Kasper Electric, Freshwater & Son's, Boston Electric, Bright Energy Solutions)
- **2026-02-24:** Check email from labovick law

## Tools Configured
- **Resend API** (`re_XzNJBAKJ_JH796HprCrdKaUCrvtE1wMHC`) — Programmatic email via `skills/resend-email/send-email.js`
- **Discord Bot** — Admin access, credentials at `~/.config/openclaw/discord.json`
- **Himalaya** installed but GMX blocked it (use Resend instead)

## Daily Morning Email (Cron)
- **Schedule:** 9:00 AM daily (`0 9 * * *`)
- **Script:** `/home/krush/.openclaw/workspace/skills/resend-email/marketing-email.js`
- **Includes:**
  - S&P 500 & NASDAQ market summary
  - RankGeo Pro marketing ideas
  - Outstanding todos from calendar
- **From:** jeremy@rankgeo.pro
- **To:** luckyjer360@gmail.com, ecswestllc@gmail.com
- **Log:** `/tmp/marketing-email.log`

## Project Tracking
- We now use a local project board instead of Monday.com
- Access the current project board at: file:///home/krush/project%20board/index.html
- All task tracking is managed through this local system
- Local calendar at `/home/krush/Documents/calendar_data.json` remains the source of truth for tasks and goals

## OpenClaw Config Rule
- **NEVER edit /home/krush/.openclaw/openclaw.json** unless Jeremy explicitly gives permission
- This file controls gateway, agents, models, and sub-agents
- Breaking it causes auth errors and breaks the system
- If changes are needed, ask Jeremy to do it himself

## Browser Access
- Jeremy has provided browser access via Chrome Browser Relay
- When tab is attached (green badge), I can control the active tab
- Perfect for web development previews and testing

## Outreach Projects Location
- All outreach project data is stored in `/home/krush/.openclaw/workspace/data/`
- Includes prospect lists, templates, and tracking for all campaigns

## GEO Outreach Prospects
- **Kasper Electric** (Lake Park/PBG) — Michelle Clary, michelle@kasperelectric.com | 40+ years, E-E-A-T gap
- **Freshwater & Son's Electric** (Riviera Beach/PBG) — Mark Freshwater, mark@freshwaterelectric.com | Luxury custom homes
- **Boston Electric** (West Palm Beach) — Local market leader
- **Bright Energy Solutions** (Palm Beach Gardens) — Solar/Energy focus