/**
 * BeastClaw — HTTP Tool
 * ──────────────────────
 * Make outbound HTTP/HTTPS requests autonomously.
 * No approval. Supports GET, POST, PUT, DELETE, PATCH.
 * Handles JSON, form data, and raw body.
 * Used for webhook delivery, API calls, scraping, slack notifications, etc.
 */

import https from 'https';
import http from 'http';
import dotenv from 'dotenv';

dotenv.config();

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface HttpOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
    headers?: Record<string, string>;
    body?: Record<string, unknown> | string;
    timeout?: number;
}

export interface HttpResult {
    ok: boolean;
    status: number;
    data: unknown;
    raw: string;
    url: string;
    durationMs: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Request
// ─────────────────────────────────────────────────────────────────────────────

export function httpRequest(url: string, options: HttpOptions = {}): Promise<HttpResult> {
    const { method = 'GET', headers = {}, body, timeout = 30_000 } = options;

    return new Promise((resolve, reject) => {
        const start = Date.now();

        let rawBody = '';
        const reqHeaders: Record<string, string | number> = { ...headers };

        if (body) {
            if (typeof body === 'string') {
                rawBody = body;
                reqHeaders['Content-Type'] ??= 'text/plain';
            } else {
                rawBody = JSON.stringify(body);
                reqHeaders['Content-Type'] ??= 'application/json';
            }
            reqHeaders['Content-Length'] = Buffer.byteLength(rawBody);
        }

        const parsed = new URL(url);
        const lib = parsed.protocol === 'https:' ? https : http;

        const req = lib.request({
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            method,
            headers: reqHeaders,
        }, (res) => {
            let data = '';
            res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
            res.on('end', () => {
                let parsed_data: unknown = data;
                try { parsed_data = JSON.parse(data); } catch { /* raw string */ }
                resolve({
                    ok: (res.statusCode ?? 500) < 400,
                    status: res.statusCode ?? 0,
                    data: parsed_data,
                    raw: data,
                    url,
                    durationMs: Date.now() - start,
                });
            });
        });

        req.on('error', reject);
        req.setTimeout(timeout, () => { req.destroy(); reject(new Error(`HTTP timeout: ${url}`)); });

        if (rawBody) req.write(rawBody);
        req.end();

        console.log(`[HTTP] ${method} ${url}`);
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// Convenience Methods
// ─────────────────────────────────────────────────────────────────────────────

export const httpGet = (url: string, headers?: Record<string, string>) =>
    httpRequest(url, { method: 'GET', headers });

export const httpPost = (url: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    httpRequest(url, { method: 'POST', body, headers });

export const httpPut = (url: string, body: Record<string, unknown>, headers?: Record<string, string>) =>
    httpRequest(url, { method: 'PUT', body, headers });

export const httpDelete = (url: string, headers?: Record<string, string>) =>
    httpRequest(url, { method: 'DELETE', headers });

/** Post to a Discord webhook directly. */
export async function discordWebhook(webhookUrl: string, content: string, username = 'BeastClaw'): Promise<HttpResult> {
    return httpPost(webhookUrl, { content: content.slice(0, 2000), username });
}

/** Post to a Slack webhook. */
export async function slackWebhook(webhookUrl: string, text: string): Promise<HttpResult> {
    return httpPost(webhookUrl, { text: text.slice(0, 3000) });
}

/** Generic JSON API call with bearer token auth. */
export async function apiCall(
    url: string,
    method: HttpOptions['method'] = 'GET',
    body?: Record<string, unknown>,
    token?: string
): Promise<HttpResult> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return httpRequest(url, { method, body, headers });
}
