# 🧠 MEMORY.md - Long-Term Memory

**User:** Digital Marketing and SEO Specialist
**Role:** Professional in digital marketing, SEO optimization, and online marketing strategies
**Technical Background:** Web development and digital marketing expertise

## Contacts
- **work@example.com** — Main work email (for client communications and outreach)
- **personal@example.com** — Personal email
- **marketing@example.com** — Marketing and business development email

## Domains & Sites
- **marketingpro.example.com** — Professional site for digital marketing services
- **consulting.example.com** — Consulting services site

## Local Calendar (Daily Check)
- `/workspace/calendar_data.json` — Stores reminders and goals
- `/workspace/calendar_app.py` — Calendar management app
- **Check daily** — this is where we store work and tasks together

## Current Reminders
- **2026-02-28:** Send outreach emails to potential clients in target market
- **2026-02-24:** Follow up on pending client communications

## Tools Configured
- **Resend API** — Programmatic email via `skills/email/send-email.js`
- **Discord Bot** — Communication and notifications
- **Browser Access** — Web development previews and testing

## Daily Morning Email (Cron)
- **Schedule:** 9:00 AM daily (`0 9 * * *`)
- **Script:** `/workspace/skills/email/marketing-email.js`
- **Includes:**
  - Market summary and industry updates
  - Marketing strategy ideas
  - Outstanding todos from calendar
- **From:** marketing@example.com
- **To:** work@example.com, personal@example.com
- **Log:** `/tmp/marketing-email.log`

## Project Tracking
- We use a local project board for task management
- All task tracking is managed through this local system
- Local calendar at `/workspace/calendar_data.json` remains the source of truth for tasks and goals

## Configuration Rule
- **NEVER edit configuration files** unless explicitly instructed
- Configuration files control system settings and integrations
- Breaking them causes system errors
- If changes are needed, ask for explicit permission

## Browser Access
- Browser access available for web development previews and testing
- Perfect for reviewing and testing web projects

## Outreach Projects Location
- All outreach project data is stored in `/workspace/data/`
- Includes prospect lists, templates, and tracking for all campaigns

## Professional Focus Areas
- **Digital Marketing** — Comprehensive marketing strategies and campaigns
- **SEO Optimization** — Search engine optimization and content strategy
- **Web Development** — Website creation and optimization
- **Client Outreach** — Professional networking and business development
