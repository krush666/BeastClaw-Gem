import {
    Client,
    IntentsBitField,
    Events,
    Message,
    TextChannel,
} from 'discord.js';
import axios from 'axios';
import dotenv from 'dotenv';
import { pendingAnnouncements } from './server';

dotenv.config();

const GATEWAY_URL = `http://localhost:${process.env.PORT ?? 18789}`;
const GATEWAY_TOKEN = process.env.BEASTCLAW_TOKEN ?? '';
const DISCORD_TOKEN = process.env.DISCORD_TOKEN ?? '';

const headers = { Authorization: `Bearer ${GATEWAY_TOKEN}` };

const client = new Client({
    intents: [
        IntentsBitField.Flags.Guilds,
        IntentsBitField.Flags.GuildMessages,
        IntentsBitField.Flags.MessageContent,
    ],
});

// ─────────────────────────────────────────────────────────────────────────────
// Bot Ready
// ─────────────────────────────────────────────────────────────────────────────

client.once(Events.ClientReady, c => {
    console.log(`[DISCORD] Logged in as ${c.user.tag}`);
    console.log(`[DISCORD] Beast Mode: ACTIVE 🔥`);
    // Start announcement poller
    startAnnouncementPoller();
});

// ─────────────────────────────────────────────────────────────────────────────
// Message Handler — Command Router
// ─────────────────────────────────────────────────────────────────────────────

client.on(Events.MessageCreate, async (msg: Message) => {
    if (msg.author.bot) return;
    const content = msg.content.trim();

    // ── /spawn <task>
    if (content.startsWith('/spawn ') || content.startsWith('/beast ')) {
        const task = content.replace(/^\/(spawn|beast)\s+/, '').trim();
        if (!task) { await msg.reply('⚠️ Usage: `/spawn <task description>`'); return; }

        try {
            const res = await axios.post(`${GATEWAY_URL}/agent/spawn`, {
                task,
                channelId: msg.channelId,
                channelType: 'discord',
            }, { headers });

            await msg.reply(
                `🚀 **Beast-Spawn initiated!**\n> **Task:** ${task}\n> **Run ID:** \`${res.data.run_id}\`\n_I'll post here when complete._`
            );
        } catch (err: unknown) {
            const e = err instanceof Error ? err.message : String(err);
            await msg.reply(`❌ Spawn failed: ${e}`);
        }
        return;
    }

    // ── /status <run_id>
    if (content.startsWith('/status ')) {
        const run_id = content.replace('/status ', '').trim();
        try {
            const res = await axios.get(`${GATEWAY_URL}/agent/runs/${run_id}`, { headers });
            const run = res.data;
            await msg.reply(
                `📊 **Run Status**\n> **ID:** \`${run.id}\`\n> **Status:** ${statusEmoji(run.status)} ${run.status}\n> **Task:** ${run.task}`
            );
        } catch {
            await msg.reply(`❌ Run not found: \`${run_id}\``);
        }
        return;
    }

    // ── /runs  (list recent)
    if (content === '/runs') {
        try {
            const res = await axios.get(`${GATEWAY_URL}/agent/runs?limit=5`, { headers });
            const runs = res.data as Array<{ id: string; status: string; task: string }>;
            if (!runs.length) { await msg.reply('No runs yet.'); return; }
            const lines = runs.map(r => `${statusEmoji(r.status)} \`${r.id.slice(0, 8)}\` — ${r.task.slice(0, 60)}`);
            await msg.reply(`**Recent Runs:**\n${lines.join('\n')}`);
        } catch (err) {
            await msg.reply(`❌ Error fetching runs.`);
        }
        return;
    }

    // ── /beastmode  (info)
    if (content === '/beastmode' || content === '/info') {
        await msg.reply(
            `🦅 **BeastClaw v0.1 — Beast Mode Active**\n` +
            `\`/spawn <task>\` — Launch a background sub-agent\n` +
            `\`/status <run_id>\` — Check run status\n` +
            `\`/runs\` — List recent 5 runs\n` +
            `Gateway: \`${GATEWAY_URL}\``
        );
        return;
    }

    // ── Default: route as chat message to BeastClaw Agent
    if (content.startsWith('/chat ') || msg.mentions.has(client.user!)) {
        const userMsg = content.replace('/chat ', '').replace(`<@${client.user!.id}>`, '').trim();
        try {
            const res = await axios.post(`${GATEWAY_URL}/chat/completions`, {
                messages: [{ role: 'user', content: userMsg }],
                thread_id: msg.channelId,
            }, { headers });
            const reply = res.data.choices?.[0]?.message?.content ?? 'No response.';
            await msg.reply(reply.slice(0, 2000));
        } catch (err: unknown) {
            const e = err instanceof Error ? err.message : String(err);
            await msg.reply(`❌ Error: ${e}`);
        }
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Announcement Poller — checks pendingAnnouncements and routes to Discord
// ─────────────────────────────────────────────────────────────────────────────

function startAnnouncementPoller(): void {
    setInterval(async () => {
        for (const [run_id, ann] of pendingAnnouncements.entries()) {
            if (ann.channel_type !== 'discord' || !ann.channel_id) {
                pendingAnnouncements.delete(run_id);
                continue;
            }
            try {
                const channel = await client.channels.fetch(ann.channel_id) as TextChannel | null;
                if (channel?.isTextBased()) {
                    let content = ann.summary.slice(0, 1900);
                    if (ann.artifact) {
                        content += `\n\n\`\`\`md\n${ann.artifact.slice(0, 500)}\n\`\`\``;
                    }
                    await channel.send(content);
                }
            } catch (err) {
                console.warn(`[DISCORD] Failed to announce run_id=${run_id?.slice(0, 8)}`);
            }
            pendingAnnouncements.delete(run_id);
        }
    }, 3000);
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function statusEmoji(status: string): string {
    return { pending: '⏳', running: '🔄', complete: '✅', failed: '❌' }[status] ?? '❓';
}

// ─────────────────────────────────────────────────────────────────────────────
// Start
// ─────────────────────────────────────────────────────────────────────────────

if (!DISCORD_TOKEN) {
    console.warn('[DISCORD] No DISCORD_TOKEN set — skipping login. Set token in .env to enable.');
} else {
    client.login(DISCORD_TOKEN).catch(err => {
        console.error('[DISCORD] Login failed:', err.message);
    });
}

export default client;
