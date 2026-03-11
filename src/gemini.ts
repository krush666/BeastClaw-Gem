/**
 * BeastClaw — Gemini Provider
 * ─────────────────────────────────
 * Google Gemini API client for gemini-3.1-flash-lite-preview model
 * Supports streaming and non-streaming modes.
 * Provider name: gemini
 * API type: google-gemini
 */

import https from 'https';
import http from 'http';
import dotenv from 'dotenv';

dotenv.config();

// ─────────────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────────────

export const GEMINI_CONFIG = {
    name: 'gemini',
    baseUrl: process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1',
    apiKey: process.env.GEMINI_API_KEY ?? '',
    apiType: 'google-gemini' as const,
    models: {
        primary: process.env.GEMINI_PRIMARY_MODEL ?? 'gemini-3.1-flash-lite-preview',
        subAgent: process.env.GEMINI_SUB_AGENT_MODEL ?? 'gemini-3.1-flash-lite-preview',
    },
} as const;

const GEMINI_TIMEOUT_MS = Math.max(
    10_000,
    parseInt(process.env.GEMINI_TIMEOUT_MS ?? '180000', 10)
);
const GEMINI_MAX_RETRIES = Math.max(
    0,
    parseInt(process.env.GEMINI_MAX_RETRIES ?? '1', 10)
);
const GEMINI_RETRY_DELAY_MS = Math.max(
    250,
    parseInt(process.env.GEMINI_RETRY_DELAY_MS ?? '1500', 10)
);
const GEMINI_MAX_TOKENS_DEFAULT = Math.max(
    512,
    parseInt(process.env.GEMINI_MAX_TOKENS ?? '32000', 10)
);

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface GeminiContent {
    role: 'user' | 'model';
    parts: Array<{
        text?: string;
        inline_data?: {
            mime_type: string;
            data: string; // base64 encoded
        };
    }>;
}

export interface GeminiChatMessage {
    role: 'user' | 'assistant';
    content: string;
}

export interface GeminiChatCompletionOptions {
    model?: string;
    messages: GeminiChatMessage[];
    temperature?: number;
    max_tokens?: number;
    stream?: boolean;
}

export interface GeminiChatCompletionResponse {
    id: string;
    object: string;
    model: string;
    choices: Array<{
        index: number;
        message: {
            role: 'assistant';
            content: string;
        };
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
 * Call the Google Gemini API chat/completions endpoint.
 * Returns the full response object on success.
 */
export async function geminiChat(
    options: GeminiChatCompletionOptions
): Promise<GeminiChatCompletionResponse> {
    const {
        model = GEMINI_CONFIG.models.primary,
        messages,
        temperature = 0.7,
        max_tokens = GEMINI_MAX_TOKENS_DEFAULT,
        stream = false, // Set to false for non-streaming responses
    } = options;

    if (!GEMINI_CONFIG.apiKey) {
        throw new Error(
            `No API key found for Gemini. Please set GEMINI_API_KEY in .env.`
        );
    }

    // Convert messages to Gemini format
    const contents = messages.map(msg => ({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text: msg.content }]
    }));

    const body = JSON.stringify({
        contents,
        generationConfig: {
            temperature,
            maxOutputTokens: max_tokens,
        },
        safetySettings: [
            {
                category: 'HARM_CATEGORY_HARASSMENT',
                threshold: 'BLOCK_MEDIUM_AND_ABOVE'
            },
            {
                category: 'HARM_CATEGORY_HATE_SPEECH',
                threshold: 'BLOCK_MEDIUM_AND_ABOVE'
            },
            {
                category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT',
                threshold: 'BLOCK_MEDIUM_AND_ABOVE'
            },
            {
                category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
                threshold: 'BLOCK_MEDIUM_AND_ABOVE'
            }
        ]
    });

    const url = new URL(`${GEMINI_CONFIG.baseUrl}/models/${model}:generateContent`);
    url.searchParams.append('key', GEMINI_CONFIG.apiKey);
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;

    const runOnce = () => new Promise<GeminiChatCompletionResponse>((resolve, reject) => {
        const reqOptions = {
            hostname: url.hostname,
            port: url.port || (isHttps ? 443 : 80),
            path: url.pathname + (url.search ?? ''),
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body),
                'User-Agent': 'BeastClaw/0.1 (google-gemini)',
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
                            reject(new Error('Gemini upstream timeout (524)'));
                            return;
                        }
                        reject(new Error(`Gemini upstream error (${statusCode}): ${trimmed.slice(0, 200)}`));
                        return;
                    }

                    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
                        if (/error code:\s*524/i.test(trimmed)) {
                            reject(new Error('Gemini upstream timeout (524)'));
                            return;
                        }
                        reject(new Error(`Gemini non-JSON response: ${trimmed.slice(0, 200)}`));
                        return;
                    }

                    const geminiResponse = JSON.parse(data) as {
                        candidates: Array<{
                            content: {
                                parts: Array<{ text: string }>;
                            };
                            finishReason: string;
                        }>;
                        usageMetadata?: {
                            promptTokenCount: number;
                            candidatesTokenCount: number;
                            totalTokenCount: number;
                        };
                        error?: { message?: string; code?: string };
                    };

                    console.log('[GEMINI] Raw response:', JSON.stringify(geminiResponse, null, 2));

                    if (geminiResponse.error) {
                        reject(new Error(`Gemini API error: ${geminiResponse.error.message ?? JSON.stringify(geminiResponse.error)}`));
                        return;
                    }

                    // Convert Gemini response to OpenAI-compatible format
                    const convertedResponse: GeminiChatCompletionResponse = {
                        id: `gemini-${Date.now()}`,
                        object: 'chat.completion',
                        model: model,
                        choices: geminiResponse.candidates.map((candidate, index) => ({
                            index,
                            message: {
                                role: 'assistant',
                                content: candidate.content.parts[0]?.text ?? ''
                            },
                            finish_reason: candidate.finishReason
                        })),
                        usage: geminiResponse.usageMetadata ? {
                            prompt_tokens: geminiResponse.usageMetadata.promptTokenCount,
                            completion_tokens: geminiResponse.usageMetadata.candidatesTokenCount,
                            total_tokens: geminiResponse.usageMetadata.totalTokenCount
                        } : undefined
                    };

                    resolve(convertedResponse);
                } catch {
                    if (/error code:\s*524/i.test(data)) {
                        reject(new Error('Gemini upstream timeout (524)'));
                        return;
                    }
                    reject(new Error(`Failed to parse Gemini response: ${data.slice(0, 300)}`));
                }
            });
        });

        req.on('error', reject);
        req.setTimeout(GEMINI_TIMEOUT_MS, () => {
            req.destroy();
            reject(new Error(`Gemini request timed out after ${Math.round(GEMINI_TIMEOUT_MS / 1000)}s`));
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

            if (!retryable || attempt >= GEMINI_MAX_RETRIES) {
                throw err;
            }

            attempt++;
            const backoffMs = GEMINI_RETRY_DELAY_MS * attempt;
            console.warn(`[GEMINI] Retry ${attempt}/${GEMINI_MAX_RETRIES} after error: ${msg}`);
            await new Promise(r => setTimeout(r, backoffMs));
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-agent helper (uses gemini-3.1-flash-lite-preview by default)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Simple single-turn call optimised for sub-agent / Beast-Spawn tasks.
 * Uses GEMINI_CONFIG.models.subAgent by default.
 */
export async function geminiSubAgentChat(
    task: string,
    systemPrompt?: string
): Promise<string> {
    const messages: GeminiChatMessage[] = [
        {
            role: 'user',
            content: systemPrompt ??
                'You are BeastClaw, a technical SEO sub-agent. Complete the assigned task with precision and maximum technical authority. Return clean Markdown.',
        },
        { role: 'user', content: task },
    ];

    const response = await geminiChat({
        model: GEMINI_CONFIG.models.subAgent,
        messages,
        temperature: 0.3,
        max_tokens: 2048,
    });

    return response.choices[0]?.message?.content ?? '[No content returned]';
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider connection test
// ─────────────────────────────────────────────────────────────────────────────

export async function testGeminiConnection(): Promise<{
    ok: boolean;
    model: string;
    message: string;
    latencyMs?: number;
}> {
    const start = Date.now();
    try {
        const res = await geminiChat({
            model: GEMINI_CONFIG.models.primary,
            messages: [{ role: 'user', content: 'Reply with exactly: BEASTCLAW_OK' }],
            max_tokens: 20,
            temperature: 0,
        });
        const latencyMs = Date.now() - start;
        const content = res.choices[0]?.message?.content ?? '';
        return {
            ok: true,
            model: GEMINI_CONFIG.models.primary,
            message: content,
            latencyMs,
        };
    } catch (err: unknown) {
        return {
            ok: false,
            model: GEMINI_CONFIG.models.primary,
            message: err instanceof Error ? err.message : String(err),
        };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI test runner
// ─────────────────────────────────────────────────────────────────────────────

if (process.argv[1] && process.argv[1].endsWith('gemini.ts')) {
    console.log('[GEMINI] Testing connection...');
    console.log('[GEMINI] Provider:', GEMINI_CONFIG.name);
    console.log('[GEMINI] Base URL:', GEMINI_CONFIG.baseUrl);
    console.log('[GEMINI] Primary Model:', GEMINI_CONFIG.models.primary);
    console.log('[GEMINI] Sub-Agent Model:', GEMINI_CONFIG.models.subAgent);
    console.log('---');

    testGeminiConnection().then(result => {
        if (result.ok) {
            console.log(`✅ Connected! Response: "${result.message}" | Latency: ${result.latencyMs}ms`);
        } else {
            console.error(`❌ Connection failed: ${result.message}`);
            process.exit(1);
        }
    });
}
