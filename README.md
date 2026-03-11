[BEASTCLAW OPERATIONAL - 2026]

# BeastClaw - AI Agent for Technical SEO & Web Development

BeastClaw is a high-performance, agentic AI system built for technical SEO professionals. Has ability spawn subagents at anytime for any tasks without tying up your main agent.

---
## BeastClaw doesn't require confirmation gates. When you spawn an agent, it is assumed you want it to succeed. The agent has raw access to:

-  **Filesystem (`fs.*`)**: Read, write, append, delete, list, move, copy, make directories, and find files.
-  **Shell (`shell.*`)**: Unrestricted shell execution (`shell.exec`, `npm`, `git`). It runs `bash` on Linux and `powershell` on Windows. 
-  *Cron Scheduler (`cron.*`)**: The AI can schedule its own recurring background tasks using standard cron syntax. Persists across server restarts.
-  *Email (`email.*`)**: Direct SMTP integration via Nodemailer. The AI can send plain text, HTML, or full artifact reports autonomously.
-   *HTTP/Webhooks (`http.*`)**: Full proxy-free requests (GET, POST, PUT, DELETE) for hitting APIs, scraping, or pushing to Slack/Discord webhooks.

## Available Skills

### `/audit [URL]`
Performs a comprehensive website audit:
- Heading structure analysis (H1-H4)
- Schema markup detection
- Client history lookup from database
- SEO issues and recommendations

**Usage:** `/audit https://rankgeo.pro`

---

## Developer Setup

### Prerequisites
- Node.js 22.0.0 or higher
- Git

### Installation

#### Windows Setup (Recommended)
For Windows users, see our comprehensive [Windows Setup Guide](README-Windows.md) with step-by-step instructions.

**Quick Windows Setup:**
1. **Install Node.js 22.0.0+**
   - Download from [nodejs.org](https://nodejs.org)
   - Run installer (check "Add to PATH")

2. **Clone and Install**
   ```powershell
   git clone https://github.com/krush666/BeastClaw-Gem.git
   cd BeastClaw-Gem
   npm install
   ```

3. **Get API Keys**
   - [Gemini API Key](https://aistudio.google.com/api-keys)
   - [Resend API Key](https://resend.com/register)

4. **Configure Environment**
   ```powershell
   copy .env.github .env
   # Edit .env with your API keys
   ```

5. **Initialize Database**
   ```powershell
   npm run db:init
   ```

6. **Start Application**
   ```powershell
   npm run dev
   ```

#### Linux/macOS Setup
1. **Clone the repository:**
   ```bash
   git clone https://github.com/krush666/BeastClaw-Gem.git
   cd BeastClaw-Gem
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Set up environment variables:**
   ```bash
   # Copy the template file
   cp .env.github .env
   
   # Edit .env with your own API keys
   # See .env.github for required variables and examples
   ```

4. **Initialize the database:**
   ```bash
   npm run db:init
   ```

5. **Start the development server:**
   ```bash
   npm run dev
   ```

### Environment Variables

Copy `.env.github` to `.env` and fill in your API keys:

- **AI Provider**: Set your Groq/OpenAI API key in `GROQ_API_KEY` or `AI_API_KEY`
- **Discord Bot**: Add your Discord bot token and client ID for Discord integration
- **Telegram Bot**: Add your Telegram bot token for Telegram integration
- **SMTP**: Configure email settings for sending notifications
- **Database**: Customize `DB_PATH` if needed

### Security Note

⚠️ **Important**: The `.env` file contains sensitive API keys and is ignored by git. Never commit your `.env` file to the repository. Use `.env.github` as a template for setting up your local environment.

### Available Commands

```bash
npm run dev          # Start development server
npm run build        # Build for production
npm start           # Start production server
npm run db:init     # Initialize database
```

---

## Project Structure

```
BeastClaw/
├── src/                    # TypeScript source files
│   ├── server.ts          # Main server
│   ├── gateway.ts         # API gateway
│   ├── haimaker.ts        # AI integration
│   ├── spawner.ts         # Sub-agent management
│   ├── db.ts              # Database operations
│   └── tools/             # Custom tools
├── public/                # Static web assets
│   ├── index.html
│   ├── app.js
│   └── style.css
├── skills/                # AI skill modules
│   ├── api-gateway/
│   ├── daily-briefing/
│   ├── email/
│   └── spawn/
├── workspace/             # Runtime data
│   ├── beastclaw.db       # SQLite database
│   ├── leads/            # Lead data
│   ├── outreach/         # Outreach templates
│   └── templates/        # Email templates
├── scripts/               # Utility scripts
├── docs/                  # Documentation
├── .env                   # Environment variables (local only)
├── .env.github            # Environment template (for GitHub)
├── package.json           # Dependencies & scripts
└── README.md             # This file
```


---

## Development

bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build


---

## Tech Stack

- **Framework:** Astro
- **Styling:** Tailwind CSS
- **Database:** SQLite (beastclaw.db)
- **AI:** Haimaker (MiniMax-M2.1)

---

## Beast Mode Commands

| Command | Description |
|---------|-------------|
| `/audit [url]` | Full site audit with DB lookup |
| `/spawn [task]` | Launch sub-agent |
| `/cron [action]` | Schedule recurring tasks |

---

## Workspace Notes

- **Root:** `C:\Users\me\Desktop\Beastclaw\workspace`
- **Database:** `beastclaw.db` in workspace root
- **Use `cmd /c` for Windows shell operations**
- **Use relative paths from workspace (no `workspace/` prefix)**

---

## Quick Reference

bash
# Check current directory
pwd

# List files (Windows)
dir

# Read file
type filename.md

# Write file (fs.write)
fs.write

# Append to file
fs.append

