import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

const WORKSPACE_PATH = path.join(process.cwd(), 'workspace');

type SearchResult = {
    title: string;
    link: string;
    snippet: string;
};

/**
 * Scrape the text content of a website
 */
export async function scrape(url: string, waitMs = 2000): Promise<{ title: string; text: string; url: string }> {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (waitMs > 0) await page.waitForTimeout(waitMs);

        const title = await page.title();
        const text = await page.evaluate(() => document.body.innerText);
        const currentUrl = page.url();

        return { title, text: text.slice(0, 5000), url: currentUrl };
    } finally {
        await browser.close();
    }
}

/**
 * Take a full-page screenshot of a website
 */
export async function screenshot(url: string, filename: string): Promise<{ path: string; url: string }> {
    const browser = await chromium.launch({ headless: true });
    try {
        const targetPath = path.join(WORKSPACE_PATH, filename);
        // Ensure parent dir exists
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });

        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
        await page.screenshot({ path: targetPath, fullPage: true });

        return { path: filename, url: page.url() };
    } finally {
        await browser.close();
    }
}

/**
 * Perform a Google Search (Basic)
 */
export async function search(query: string): Promise<any[]> {
    const normalizedQuery = String(query ?? '').trim();
    if (!normalizedQuery) return [];

    // First try lightweight HTML search parsing (more stable than Google DOM selectors).
    try {
        const ddgUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(normalizedQuery)}`;
        const resp = await fetch(ddgUrl, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
            }
        });
        if (resp.ok) {
            const html = await resp.text();
            const parsed = parseDuckDuckGoHtml(html);
            if (parsed.length > 0) {
                return parsed.slice(0, 8);
            }
        }
    } catch {
        // Fall through to browser-rendered fallback.
    }

    // Fallback: existing browser-rendered Google extraction.
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(normalizedQuery)}`;
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });

        const results = await page.evaluate(() => {
            const items = Array.from(document.querySelectorAll('div.g'));
            return items.map((div: any) => ({
                title: div.querySelector('h3')?.innerText ?? '',
                link: div.querySelector('a')?.href ?? '',
                snippet: (div.querySelector('div.VwiC3b') as any)?.innerText ?? ''
            })).filter(r => r.title && r.link);
        });

        return results.slice(0, 8);
    } finally {
        await browser.close();
    }
}

function parseDuckDuckGoHtml(html: string): SearchResult[] {
    const results: SearchResult[] = [];
    const rowRegex = /<div[^>]*class="[^"]*result[^"]*"[\s\S]*?<\/div>\s*<\/div>/gi;
    const rows = html.match(rowRegex) ?? [];

    for (const row of rows) {
        const titleMatch = row.match(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!titleMatch) continue;

        const rawLink = decodeHtmlEntities(stripTags(titleMatch[1]));
        const title = decodeHtmlEntities(stripTags(titleMatch[2])).trim();
        const snippetMatch = row.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
            || row.match(/<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
        const snippet = snippetMatch ? decodeHtmlEntities(stripTags(snippetMatch[1])).trim() : '';

        const link = normalizeDdgLink(rawLink);
        if (!title || !link) continue;
        results.push({ title, link, snippet });
    }

    return results;
}

function normalizeDdgLink(link: string): string {
    const trimmed = link.trim();
    if (!trimmed) return '';

    // /l/?uddg=<encoded-target> style redirect
    const uddgMatch = trimmed.match(/[?&]uddg=([^&]+)/i);
    if (uddgMatch?.[1]) {
        try {
            return decodeURIComponent(uddgMatch[1]);
        } catch {
            return trimmed;
        }
    }
    return trimmed;
}

function stripTags(input: string): string {
    return input.replace(/<[^>]*>/g, ' ');
}

function decodeHtmlEntities(input: string): string {
    return input
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
            const code = Number.parseInt(hex, 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
        })
        .replace(/&#([0-9]+);/g, (_m, dec) => {
            const code = Number.parseInt(dec, 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
        })
        .replace(/\s+/g, ' ');
}
