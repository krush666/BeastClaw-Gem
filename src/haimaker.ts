/**
 * BeastClaw — Haimaker.ai Provider
 * ─────────────────────────────────
 * OpenAI-compatible completions client pointed at https://api.haimaker.ai/v1
 * Supports streaming and non-streaming modes.
 * Provider name: haimaker
 * API type: openai-completions
 */

import https from 'https';
import http from 'http';
import dotenv from 'dotenv';

dotenv.config();

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

export const HAIMAKER_CONFIG = {
    name: 'haimaker',
    baseUrl: process.env.AI_BASE_URL ?? 'https://api.haimaker.ai/v1',
    apiKey: process.env.AI_API_KEY ?? process.env.GROQ_API_KEY ?? '',
    subAgentApiKey: process.env.SUB_AGENT_API_KEY ?? process.env.AI_API_KEY ?? process.env.GROQ_API_KEY ?? '',
    apiType: 'openai-completions' as const,
    models: {
        primary: process.env.PRIMARY_MODEL ?? 'minimax/MiniMax-M2.1',
        subAgent: process.env.SUB_AGENT_MODEL ?? 'openai/gpt-oss-120b',
    },
} as const;

const HAIMAKER_TIMEOUT_MS = Math.max(
    10_000,
    parseInt(process.env.HAIMAKER_TIMEOUT_MS ?? '180000', 10)
);
const HAIMAKER_MAX_RETRIES = Math.max(
    0,
    parseInt(process.env.HAIMAKER_MAX_RETRIES ?? '1', 10)
);
const HAIMAKER_RETRY_DELAY_MS = Math.max(
    250,
    parseInt(process.env.HAIMAKER_RETRY_DELAY_MS ?? '1500', 10)
);
const HAIMAKER_MAX_TOKENS_DEFAULT = Math.max(
    512,
    parseInt(process.env.HAIMAKER_MAX_TOKENS ?? '32000', 10)
);

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ChatMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

export interface ChatCompletionOptions {
    model?: string;
    messages: ChatMessage[];
    temperature?: number;
    max_tokens?: number;
    stream?: boolean;
}

export interface ChatCompletionResponse {
    id: string;
    object: string;
    model: string;
    choices: Array<{
        index: number;
        message: ChatMessage;
        finish_reason: string;
    }>;
    usage?: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Completion Function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Call the Haimaker.ai chat/completions endpoint.
 * Returns the full response object on success.
 */
export async function haimakerChat(
    options: ChatCompletionOptions
): Promise<ChatCompletionResponse> {
    const {
        model = HAIMAKER_CONFIG.models.primary,
        messages,
        temperature = 0.7,
        max_tokens = HAIMAKER_MAX_TOKENS_DEFAULT,
        stream = true,
    } = options;

    const resolvedApiKey = (model === HAIMAKER_CONFIG.models.subAgent || model.toLowerCase().includes('gpt'))
        ? HAIMAKER_CONFIG.subAgentApiKey
        : HAIMAKER_CONFIG.apiKey;

    if (!resolvedApiKey) {
        throw new Error(
            `No API key found for model ${model}. Please set AI_API_KEY, GROQ_API_KEY, or SUB_AGENT_API_KEY in .env.`
        );
    }

    const body = JSON.stringify({ model, messages, temperature, max_tokens });
    const url = new URL(`${HAIMAKER_CONFIG.baseUrl}/chat/completions`);
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;

    const runOnce = () => new Promise<ChatCompletionResponse>((resolve, reject) => {
        const reqOptions = {
            hostname: url.hostname,
            port: url.port || (isHttps ? 443 : 80),
            path: url.pathname + (url.search ?? ''),
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${resolvedApiKey}`,
                'Content-Length': Buffer.byteLength(body),
                'User-Agent': 'BeastClaw/0.1 (openai-completions)',
            },
        };

        const req = lib.request(reqOptions, (res) => {
            let data = '';
            res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
            res.on('end', () => {
                try {
                    const statusCode = res.statusCode ?? 0;
                    const trimmed = data.trim();

                    if (statusCode >= 500 && statusCode !== 200) {
                        if (statusCode === 524 || /error code:\s*524/i.test(trimmed)) {
                            reject(new Error('Haimaker upstream timeout (524)'));
                            return;
                        }
                        reject(new Error(`Haimaker upstream error (${statusCode}): ${trimmed.slice(0, 200)}`));
                        return;
                    }

                    if (!trimmed.startsWith('{')) {
                        if (/error code:\s*524/i.test(trimmed)) {
                            reject(new Error('Haimaker upstream timeout (524)'));
                            return;
                        }
                        reject(new Error(`Haimaker non-JSON response: ${trimmed.slice(0, 200)}`));
                        return;
                    }

                    const parsed = JSON.parse(data) as ChatCompletionResponse & {
                        error?: { message?: string; code?: string };
                    };
                    if (parsed.error) {
                        reject(new Error(`Haimaker API error: ${parsed.error.message ?? JSON.stringify(parsed.error)}`));
                    } else {
                        resolve(parsed);
                    }
                } catch {
                    if (/error code:\s*524/i.test(data)) {
                        reject(new Error('Haimaker upstream timeout (524)'));
                        return;
                    }
                    reject(new Error(`Failed to parse Haimaker response: ${data.slice(0, 300)}`));
                }
            });
        });

        req.on('error', reject);
        req.setTimeout(HAIMAKER_TIMEOUT_MS, () => {
            req.destroy();
            reject(new Error(`Haimaker request timed out after ${Math.round(HAIMAKER_TIMEOUT_MS / 1000)}s`));
        });

        req.write(body);
        req.end();
    });

    let attempt = 0;
    while (true) {
        try {
            return await runOnce();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const retryable =
                /timed out/i.test(msg) ||
                /timeout \(524\)|upstream timeout \(524\)|\b524\b/i.test(msg) ||
                /ECONNRESET|EAI_AGAIN|ENOTFOUND|socket hang up/i.test(msg);

            if (!retryable || attempt >= HAIMAKER_MAX_RETRIES) {
                throw err;
            }

            attempt++;
            const backoffMs = HAIMAKER_RETRY_DELAY_MS * attempt;
            console.warn(`[HAIMAKER] Retry ${attempt}/${HAIMAKER_MAX_RETRIES} after error: ${msg}`);
            await new Promise(r => setTimeout(r, backoffMs));
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-agent helper (uses gpt-oss-120b by default)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Simple single-turn call optimised for sub-agent / Beast-Spawn tasks.
 * Uses SUB_AGENT_MODEL (openai/gpt-oss-120b) by default.
 */
export async function subAgentChat(
    task: string,
    systemPrompt?: string
): Promise<string> {
    const messages: ChatMessage[] = [
        {
            role: 'system',
            content: systemPrompt ??
                'You are BeastClaw, a technical SEO sub-agent. Complete the assigned task with precision and maximum technical authority. Return clean Markdown.',
        },
        { role: 'user', content: task },
    ];

    const response = await haimakerChat({
        model: HAIMAKER_CONFIG.models.subAgent,
        messages,
        temperature: 0.3,
        max_tokens: 2048,
    });

    return response.choices[0]?.message?.content ?? '[No content returned]';
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider connection test
// ─────────────────────────────────────────────────────────────────────────────

export async function testHaimakerConnection(): Promise<{
    ok: boolean;
    model: string;
    message: string;
    latencyMs?: number;
}> {
    const start = Date.now();
    try {
        const res = await haimakerChat({
            model: HAIMAKER_CONFIG.models.primary,
            messages: [{ role: 'user', content: 'Reply with exactly: BEASTCLAW_OK' }],
            max_tokens: 20,
            temperature: 0,
        });
        const latencyMs = Date.now() - start;
        const content = res.choices[0]?.message?.content ?? '';
        return {
            ok: true,
            model: HAIMAKER_CONFIG.models.primary,
            message: content,
            latencyMs,
        };
    } catch (err: unknown) {
        return {
            ok: false,
            model: HAIMAKER_CONFIG.models.primary,
            message: err instanceof Error ? err.message : String(err),
        };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI test runner
// ─────────────────────────────────────────────────────────────────────────────

if (require.main === module) {
    console.log('[HAIMAKER] Testing connection...');
    console.log('[HAIMAKER] Provider:', HAIMAKER_CONFIG.name);
    console.log('[HAIMAKER] Base URL:', HAIMAKER_CONFIG.baseUrl);
    console.log('[HAIMAKER] Primary Model:', HAIMAKER_CONFIG.models.primary);
    console.log('[HAIMAKER] Sub-Agent Model:', HAIMAKER_CONFIG.models.subAgent);
    console.log('---');

    testHaimakerConnection().then(result => {
        if (result.ok) {
            console.log(`✅ Connected! Response: "${result.message}" | Latency: ${result.latencyMs}ms`);
        } else {
            console.error(`❌ Connection failed: ${result.message}`);
            process.exit(1);
        }
    });
}
