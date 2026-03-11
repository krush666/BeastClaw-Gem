# BeastClaw - Windows Setup Guide

**ONE SIMPLE WAY TO GET BEASTCLAW RUNNING ON WINDOWS**

## 🚀 5-Minute Setup

**Follow these exact steps in order:**

### Step 1: Install Node.js
1. Go to [nodejs.org](https://nodejs.org)
2. Download "Windows Installer (.msi)"
3. Run installer and CHECK "Add to PATH"
4. Open Command Prompt and type:
   ```
   node --version
   npm --version
   ```
   (Should show version numbers)

### Step 2: Clone and Install
Open **Command Prompt** (cmd.exe) and run these commands:
```cmd
git clone https://github.com/krush666/BeastClaw-Gem.git
cd BeastClaw-Gem
npm install
```

### Step 3: Get API Keys
1. **Gemini API Key:** Go to [https://aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) and create one
2. **Resend API Key:** Go to [https://resend.com/register](https://resend.com/register) and create one

### Step 4: Configure (EASY WAY!)
1. Start BeastClaw: `npm run dev`
2. Open http://localhost:18789 in your browser
3. Click "Configuration" in the sidebar
4. Paste your API keys into the form
5. Click "Save Configuration"

**No text editing required! Everything is done through the web interface.**

### Step 5: Initialize Database
```cmd
npm run db:init
```

### Step 6: Start BeastClaw
```cmd
npm run dev
```

### Step 7: Use It
Open browser to http://localhost:18789
Start chatting with the AI!

## 🎯 What You Get
- ✅ Gemini AI integration
- ✅ Dashboard interface  
- ✅ Sub-agent spawning
- ✅ Email functionality
- ✅ Database persistence
- ✅ File system access
- ✅ Shell command execution

## 🚨 If Something Goes Wrong
- **"Node.js not found"**: Reinstall Node.js with "Add to PATH" checked
- **"Port already in use"**: Change PORT in `.env` file
- **"Gemini non-JSON response"**: Verify your Gemini API key is correct

## 📤 GitHub Upload Instructions

**IMPORTANT:** Your `.env` file with API keys is automatically excluded from GitHub by `.gitignore`.

### To upload to GitHub:
1. Create new repository on GitHub
2. Run these commands in Command Prompt:
   ```cmd
   git init
   git add .
   git commit -m "Initial BeastClaw setup"
   git remote add origin https://github.com/yourusername/your-repo-name.git
   git push -u origin main
   ```

3. **Share `.env.example`** - This file contains template configuration without sensitive keys
4. **Keep `.env` local** - Your actual API keys stay on your machine only

### For collaborators:
1. Clone your repository
2. Copy `.env.example` to `.env`
3. Fill in their own API keys
4. Follow the setup instructions above

**That's it! No other options, no confusion. Just follow these steps.**
