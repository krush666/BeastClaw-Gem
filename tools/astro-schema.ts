import fs from 'fs';
import path from 'path';

// ─────────────────────────────────────────────────────────────────────────────
// Astro Schema Tool — JSON-LD Injector
// ─────────────────────────────────────────────────────────────────────────────
// Crawls .astro files in a given directory and injects high-density JSON-LD
// structured data schemas into the <head> section.
// Supports: BreadcrumbList, LocalBusiness, Article, WebPage, FAQPage

export interface SchemaInjectionOptions {
    rootDir: string;
    schemaType?: 'BreadcrumbList' | 'LocalBusiness' | 'Article' | 'WebPage' | 'FAQPage';
    siteName?: string;
    siteUrl?: string;
    location?: string;
}

export interface InjectionResult {
    file: string;
    injected: boolean;
    schemaType: string;
    error?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Core Injector
// ─────────────────────────────────────────────────────────────────────────────

export async function injectJsonLD(options: SchemaInjectionOptions): Promise<InjectionResult[]> {
    const {
        rootDir,
        schemaType = 'WebPage',
        siteName = 'BeastClaw Site',
        siteUrl = 'https://example.com',
        location = 'Las Vegas, NV',
    } = options;

    const astroFiles = findAstroFiles(rootDir);
    const results: InjectionResult[] = [];

    for (const filePath of astroFiles) {
        const result = await injectSingleFile(filePath, schemaType, siteName, siteUrl, location);
        results.push(result);
    }

    return results;
}

async function injectSingleFile(
    filePath: string,
    schemaType: string,
    siteName: string,
    siteUrl: string,
    location: string
): Promise<InjectionResult> {
    try {
        const content = fs.readFileSync(filePath, 'utf-8');

        // Skip if JSON-LD already exists
        if (content.includes('application/ld+json')) {
            return { file: filePath, injected: false, schemaType, error: 'JSON-LD already present' };
        }

        const schema = buildSchema(schemaType, filePath, siteName, siteUrl, location);
        const tag = `\n<script type="application/ld+json">\n${JSON.stringify(schema, null, 2)}\n</script>`;

        // Inject before </head> or after frontmatter
        let newContent: string;
        if (content.includes('</head>')) {
            newContent = content.replace('</head>', `${tag}\n</head>`);
        } else {
            // For Astro components without <head>, inject after the frontmatter fence
            const frontmatterEnd = content.indexOf('---', 3);
            if (frontmatterEnd !== -1) {
                newContent =
                    content.slice(0, frontmatterEnd + 3) +
                    `\n{/* JSON-LD Schema */}\n<script type="application/ld+json">${JSON.stringify(schema)}</script>` +
                    content.slice(frontmatterEnd + 3);
            } else {
                newContent = tag + '\n' + content;
            }
        }

        fs.writeFileSync(filePath, newContent, 'utf-8');
        return { file: filePath, injected: true, schemaType };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { file: filePath, injected: false, schemaType, error: msg };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Schema Builders
// ─────────────────────────────────────────────────────────────────────────────

function buildSchema(
    type: string,
    filePath: string,
    siteName: string,
    siteUrl: string,
    location: string
): Record<string, unknown> {
    const fileName = path.basename(filePath, '.astro');
    const pageUrl = `${siteUrl}/${fileName === 'index' ? '' : fileName}`;

    const schemas: Record<string, Record<string, unknown>> = {
        WebPage: {
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: `${fileName.charAt(0).toUpperCase() + fileName.slice(1)} | ${siteName}`,
            url: pageUrl,
            publisher: { '@type': 'Organization', name: siteName, url: siteUrl },
        },
        BreadcrumbList: {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: siteUrl },
                { '@type': 'ListItem', position: 2, name: fileName, item: pageUrl },
            ],
        },
        LocalBusiness: {
            '@context': 'https://schema.org',
            '@type': 'LocalBusiness',
            name: siteName,
            url: siteUrl,
            address: {
                '@type': 'PostalAddress',
                addressLocality: location.split(',')[0]?.trim() ?? 'Las Vegas',
                addressRegion: location.split(',')[1]?.trim() ?? 'NV',
                addressCountry: 'US',
            },
        },
        Article: {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: fileName,
            url: pageUrl,
            publisher: { '@type': 'Organization', name: siteName, url: siteUrl },
            datePublished: new Date().toISOString().split('T')[0],
        },
        FAQPage: {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: [],
        },
    };

    return schemas[type] ?? schemas['WebPage'];
}

// ─────────────────────────────────────────────────────────────────────────────
// File Discovery
// ─────────────────────────────────────────────────────────────────────────────

function findAstroFiles(dir: string, files: string[] = []): string[] {
    if (!fs.existsSync(dir)) return files;

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory() && !['node_modules', 'dist', '.astro'].includes(entry.name)) {
            findAstroFiles(fullPath, files);
        } else if (entry.isFile() && entry.name.endsWith('.astro')) {
            files.push(fullPath);
        }
    }
    return files;
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI runner
// ─────────────────────────────────────────────────────────────────────────────

if (require.main === module) {
    const rootDir = process.argv[2] ?? './workspace';
    injectJsonLD({ rootDir, schemaType: 'WebPage' }).then(results => {
        console.log('[ASTRO-SCHEMA] Results:');
        results.forEach(r => {
            const icon = r.injected ? '✅' : '⏭️';
            console.log(`  ${icon} ${r.file} → ${r.error ?? r.schemaType}`);
        });
    });
}
