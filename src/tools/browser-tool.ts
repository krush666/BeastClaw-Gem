import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';

const WORKSPACE_PATH = path.join(process.cwd(), 'workspace');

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
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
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
