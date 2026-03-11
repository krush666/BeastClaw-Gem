# Skill: audit-flow

**Trigger:** `/audit [URL]`

## Description
Perform a comprehensive SEO audit on any URL, extracting heading structure, schema markup, and cross-referencing with existing client data in beastclaw.db.

## Workflow

### Step 1: Scrape Target URL
Use `browser.scrape` to extract:
- All H1, H2, H3, H4 tags (with text content)
- Schema.org markup (JSON-LD in `<script>` tags)
- Meta tags (title, description, OG tags)

### Step 2: Query beastclaw.db
Search for existing data:
sql
SELECT * FROM documents WHERE source_url LIKE '%domain%' OR content LIKE '%domain%'
SELECT * FROM contacts WHERE company LIKE '%domain%' OR notes LIKE '%domain%'
SELECT * FROM events WHERE details LIKE '%domain%'


### Step 3: Generate Findings Summary
Present in chat:
- **Heading Analysis:** H1 count, hierarchy quality, keyword usage
- **Schema Status:** Types found (Organization, LocalBusiness, Breadcrumb, etc.)
- **Client History:** Any existing notes/documents/contacts
- **Issues Found:** Duplicate headings, missing schema, structural problems

### Step 4: Save Raw Data
Insert into documents table:
sql
INSERT INTO documents (title, source, source_url, tags, content)
VALUES (
  'Audit: [domain]',
  'audit-flow',
  '[URL]',
  'audit_raw,seo,headings,schema',
  '[JSON of all findings]'
)


## Output Format

## 🔍 Audit Results: [URL]
**Date:** [timestamp]

### 📊 Heading Analysis
- H1 Count: [n] (should be 1)
- H2 Count: [n]
- H3 Count: [n]
- Issues: [list]

### 🏷️ Schema Markup
- Types Found: [list]
- Missing: [list]

### 👤 Client History
- [relevant db findings]

### ⚠️ Issues & Recommendations
- [actionable items]


## Notes
- Always use `browser.scrape` for rendering (catches JS-rendered content)
- Extract schema from `<script type="application/ld+json">` tags
- Cross-reference domain name to find existing client records
- Save complete raw JSON for future comparison audits
