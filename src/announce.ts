import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

export interface AnnouncePayload {
    run_id: string;
    task: string;
    result?: string;
    artifact?: string;
    error?: string;
    channelId?: string;
    channelType?: string;
}

/**
 * Clean subagent output by removing runner logs and internal tags (<artifact>, <tool_call>)
 * to make it user-friendly for chat display. Full raw logs are still saved in DB.
 */
function cleanSubagentOutput(text: string): string {
    if (!text) return '';
    const filtered = text.split('\n')
        .filter(line => !line.trim().startsWith('[RUNNER]'))
        .join('\n');

    return filtered
        .replace(/<artifact>[\s\S]*?<\/artifact>/gi, '')
        .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
        .trim();
}

/**
 * Extract the actual content from a BeastClaw artifact markdown file
 */
function extractArtifactContent(artifactRaw: string): string {
    if (!artifactRaw) return '';
    const sectionMarker = '## Artifact Content\n';
    const postMarker = artifactRaw.indexOf(sectionMarker);
    if (postMarker !== -1) {
        const content = artifactRaw.substring(postMarker + sectionMarker.length);
        const endLine = content.indexOf('\n\n---');
        return (endLine !== -1 ? content.substring(0, endLine) : content).trim();
    }
    return artifactRaw.substring(0, 1000);
}

/**
 * Announce the result of a completed sub-agent run back to its originating channel.
 * Discord & Telegram bots listen for these events via a shared event bus (or webhook).
 */
export async function announceResult(payload: AnnouncePayload): Promise<void> {
    const { run_id, task, result, artifact, error, channelId, channelType } = payload;

    const status = error ? '❌ Failed' : '✅ Complete';
    const shortId = run_id.slice(0, 8);

    // Determine the main output to show user
    let displayResult = '';

    if (error) {
        displayResult = error;
    } else if (artifact) {
        displayResult = extractArtifactContent(artifact);
    } else {
        displayResult = cleanSubagentOutput(result ?? '');
    }

    const summary = [
        `**Beast-Spawn ${status}** | Run: \`${shortId}\``,
        `**Task:** ${task}`,
        `**Result:**\n${displayResult.slice(0, 2000)}`,
        artifact && !displayResult ? `\n📄 **Artifact attached.**` : '',
    ]
        .filter(Boolean)
        .join('\n\n');

    console.log(`[ANNOUNCE] Posting result for run_id=${shortId} → channel=${channelId ?? 'none'} (${channelType})`);

    // Strategy: POST to our own local gateway which then routes to Discord/Telegram
    try {
        await axios.post(
            `http://localhost:${process.env.PORT ?? 18789}/internal/announce`,
            { run_id, channel_id: channelId, channel_type: channelType, summary, artifact },
            {
                headers: { Authorization: `Bearer ${process.env.BEASTCLAW_TOKEN}` },
                timeout: 5000,
            }
        );
    } catch {
        // Non-fatal - the result is still saved in SQLite
        console.warn(`[ANNOUNCE] Could not post to internal gateway (is server up?). Result saved to DB.`);
    }
}
