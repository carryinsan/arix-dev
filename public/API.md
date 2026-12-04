# ArixDev API v1

ArixDev is a deterministic artifact-generation service intended for ArixAI and other AI agents. It creates actual output files and markup; it does not call third-party generation APIs and does not require external API keys.

## Base URL

- Local: `http://localhost:3000/api/v1`
- Deployed: `https://YOUR-ARIX-DEV-DOMAIN/api/v1`

## Authentication

Send the issued key as a Bearer token:

```http
Authorization: Bearer arx_dev_YOUR_KEY
Content-Type: application/json
```

Keep API keys on your server or in a trusted backend. Do not ship a production key in browser JavaScript, public repositories, or mobile app bundles.

## Free plan and limits

| Limit | Free plan |
|---|---:|
| Requests per day | 500 |
| Requests per month | 10,000 |
| Requests per minute | 30 |
| Request JSON body | 2 MB |
| Generated artifact response | 2.5 MB |
| Recent usage events retained | Latest 50 |

The free self-service key endpoint allows one key issuance per network per UTC day. A key is displayed once; save it securely. Limits are enforced by an atomic Redis Lua script in Upstash. Requests to tool endpoints are counted before execution, so a valid tool request that fails during generation still consumes one request. Unknown tool IDs are rejected before metering.

Vercel Hobby and Upstash platform quotas also apply. The playground is free to use within the free key's API limits; it is not an unlimited hosted-compute bypass.

## Key endpoints

### `GET /health`

Public health and deployment configuration check.

### `GET /catalog`

Public list of tool IDs, descriptions and input hints.

### `POST /keys/free`

Self-serve free key issuance, limited to one issuance per network per UTC day.

```bash
curl -X POST https://YOUR-DOMAIN/api/v1/keys/free \
  -H 'Content-Type: application/json' -d '{}'
```

Response includes `apiKey` once. Store it securely.

### `POST /keys`

Owner-only key issuance using `X-Admin-Secret: $ARIX_DEV_ADMIN_SECRET`. Limits can be lowered, never raised above the published free plan.

```bash
curl -X POST https://YOUR-DOMAIN/api/v1/keys \
  -H 'Content-Type: application/json' \
  -H 'X-Admin-Secret: YOUR_OWNER_SECRET' \
  -d '{"name":"ArixAI production"}'
```

### `GET /usage` or `GET /account`

Returns the developer key's real daily/monthly counters, per-tool usage, recent calls and configured storage backend.

### `GET /key`

Returns metadata for the authenticated key without returning its raw secret.

### `DELETE /key`

Revokes the currently authenticated key.

## Node SDK

The repository includes `sdk/arixdev.mjs`. Import `ArixDevClient` in a Node.js 20+ backend; `generate()` returns decoded artifact bytes as a `Buffer`, together with filename, MIME type, usage and warnings. Never ship the API key in browser code.

```js
import { ArixDevClient } from "./sdk/arixdev.mjs";
const client = new ArixDevClient({ baseUrl: process.env.ARIXDEV_BASE_URL, apiKey: process.env.ARIXDEV_API_KEY });
const file = await client.generate("xlsx-generator", { rows: [["Name", "Score"], ["ArixAI", 100]] });
// file.buffer contains the actual XLSX bytes.
```

## Tool invocation

All 25 capabilities use one endpoint pattern:

```http
POST /api/v1/tools/{tool-id}
Authorization: Bearer arx_dev_...
Content-Type: application/json
```

A successful response includes:

```json
{
  "ok": true,
  "tool": "markdown-generator",
  "filename": "document.md",
  "mimeType": "text/markdown; charset=utf-8",
  "encoding": "base64",
  "data": "IyBBcml4RGV2Li4u",
  "bytes": 123,
  "meta": {},
  "warnings": [],
  "usage": {"dailyUsed": 1, "monthlyUsed": 1, "limits": {"daily": 500, "monthly": 10000, "perMinute": 30}}
}
```

Decode `data` as Base64 and write it using the returned `filename` and `mimeType`.

## Capability reference — 98 to 122

| No. | Tool ID | Input contract / notes |
|---:|---|---|
| 98 | `html-generator` | `{title, body}` or `{html, css?, js?}`. Returns a complete HTML file. A supplied complete HTML document is passed through. |
| 99 | `css-engine` | `{css}` or `{rules: {selector: {property: value}}}`. Returns CSS; unsafe style/script constructs are rejected. |
| 100 | `javascript-bundler` | `{entry, files:[{path,content}]}`. Resolves local relative ESM imports and emits a dependency-free IIFE bundle. External package imports, dynamic imports, `export *`, and advanced ESM syntax are not supported. |
| 101 | `svg-generator` | `{width,height,background,shapes:[...]}` or `{svg}`. Supported shapes: rect, circle, line, text, polyline. Supplied SVG is screened for scripts, event handlers and external references. |
| 102 | `canvas-renderer` | Same drawing-command schema as the SVG generator. Returns vector SVG, not a raster PNG. |
| 103 | `chart-renderer` | `{chartType:'bar'|'line'|'pie', title?, xKey?, series:[{dataKey,label}], data:[...]}`. Returns SVG. Up to 6 series and 100 data points. |
| 104 | `interactive-dashboard-engine` | `{title, columns?, data:[objects]}`. Returns a self-contained HTML table dashboard with global search and a column filter. Up to 5,000 rows and 30 columns. |
| 105 | `pdf-generator` | `{title?, blocks:[{type:'heading'|'paragraph'|'table'|'pageBreak',...}], page?}`. `images` may contain JPEG Base64 data. Creates actual PDF 1.7. Uses standard Type 1 fonts; non-supported Unicode is replaced with `?`. |
| 106 | `docx-generator` | `{title?, fontFamily?, blocks:[paragraph/heading/table/list/pageBreak], page?}`. Creates editable Word OOXML. The selected font is referenced by family name, not embedded. |
| 107 | `xlsx-generator` | `{sheets:[{name,rows,autoFilter?}]}` or `{rows}`. Creates real XLSX workbook; formulas are stored for Excel/LibreOffice to calculate when opened. Up to 20 sheets and 5,000 rows per sheet. |
| 108 | `pptx-generator` | `{slides:[{title,body}]}` or `{slides:[{title,bullets}]}`. Creates editable PPTX with title/body text layouts. Up to 50 slides. |
| 109 | `epub-generator` | `{title,author,language?,chapters:[{title,content}]}`. Creates EPUB 3 with navigation and metadata. |
| 110 | `markdown-generator` | `{markdown}` or `{title,sections:[{heading,level,body}],text?}`. Returns a Markdown file. |
| 111 | `document-layout-engine` | `{page:{size,width,height,margin},columns,columnGap,fontSize,lineHeight}`. Returns page geometry and layout hints in PDF points. Final pagination is handled by the target renderer/application. |
| 112 | `font-manager` | `{family?}` lists supported family names. `{family,fontBase64}` validates a TTF/OTF file and returns a data URI for HTML/SVG use. Font bytes are not persisted. Custom font embedding into DOCX/PDF is not implemented. |
| 113 | `citation-bibliography-engine` | `{style:'apa'|'mla'|'chicago',sources:[{author,year,title,publisher?,site?,url?}]}`. Formats citations from supplied metadata; it does not verify source facts or URLs. |
| 114 | `table-of-contents-generator` | `{headings:[{text,level,id?}]}`. Returns nested Markdown links; it does not inject dynamic Word TOC fields. |
| 115 | `pdf-form-generator` | `{title?,fields:[{name,type:'text'|'checkbox',value?,checked?,x?,y?,width?,height?}]}`. Adds AcroForm widgets to a PDF. Coordinates are PDF points from the page bottom-left. |
| 116 | `zip-tar-packager` | `{format:'zip'|'tar',files:[{path,content}]}` or `{path,base64}`. Creates ZIP or USTAR. Unsafe archive paths are rejected. |
| 117 | `compression-engine` | `{data}` or `{dataBase64,encoding:'base64',algorithm:'gzip'|'deflate'|'brotli'}`. Returns compressed bytes. |
| 118 | `archive-integrity-validator` | `{archiveBase64}` or `{archive}`. Validates ZIP central directory, compression output, sizes and CRC32, or TAR checksums. |
| 119 | `thumbnail-preview-generator` | `{title,text|markdown|html}`. Creates an SVG paper-style layout preview; this is an approximation, not a PDF rasterization. |
| 120 | `application-packaging-engine` | `{name,version?,description?,files:[{path,content|base64}]}`. Creates an application ZIP with an `arixdev-package.json` manifest. It packages supplied files; it does not compile framework applications or install dependencies. |
| 121 | `diagram-renderer` | `{nodes:[{id,label}],edges:[{from,to}]}`. Produces layered flow/architecture SVG. Up to 80 nodes and 200 edges. |
| 122 | `mathematical-formula-renderer` | `{formula}` or `{latex}`. Supports simple fractions, square roots, powers, subscripts, common Greek symbols and basic operators; this is not a full LaTeX engine. |

## Example: generate a Word document

```bash
curl -X POST 'https://YOUR-DOMAIN/api/v1/tools/docx-generator' \
  -H 'Authorization: Bearer arx_dev_YOUR_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"title":"ArixDev report","blocks":[{"type":"heading","level":1,"text":"Summary"},{"type":"paragraph","text":"Generated from an AI agent."}]}'
```

The API returns the file as Base64 in `data`. Decode it to `document.docx`.

## Error codes

- `401 UNAUTHORIZED`: Missing, invalid or revoked API key.
- `403 ADMIN_FORBIDDEN`: Owner secret missing or invalid.
- `404 UNKNOWN_TOOL` / `NOT_FOUND`: Unknown route or tool ID.
- `413 BODY_TOO_LARGE` / `OUTPUT_TOO_LARGE`: Input or artifact exceeds the service cap.
- `429 RATE_LIMITED`: Daily, monthly or per-minute plan limit reached. A `Retry-After` header is supplied for throttling.
- `503 REDIS_NOT_CONFIGURED`: Upstash is required for deployed usage accounting.

## Operational notes

- No runtime npm dependencies. Node built-ins are used for cryptography, compression and HTTP.
- Upstash Redis REST is required in production; the service fails closed if it is absent.
- Local ephemeral memory mode is only for local smoke testing, not production usage metering.
- API-key hashes are stored, not raw API keys. A newly issued raw key is returned once.
- Request content and generated artifacts are not written to Redis. Only counters and short tool/timestamp usage records are stored.
