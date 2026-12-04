# Security and operational model

- API keys use the `arx_dev_` prefix and are generated from cryptographically secure random bytes.
- Only SHA-256 hashes of API keys are stored in Redis; raw keys are returned at issuance time only.
- Admin issuance is protected by `ARIX_DEV_ADMIN_SECRET`; compare is constant-time.
- Free self-service issuance is limited to one key per forwarded network address per UTC day. It is a basic abuse barrier, not identity verification.
- Daily, monthly and per-minute counters are enforced atomically with a Redis Lua script.
- Tool requests are bounded to 2 MB JSON and artifacts to 2.5 MB. Individual tool handlers also impose row/node/file-count limits.
- ZIP/TAR paths are normalized and traversal is rejected. SVG is screened for script and external-reference vectors.
- CORS defaults to `*` for a public token-authenticated API. Configure `ARIX_DEV_ALLOWED_ORIGINS` for your app origins. No cookie-based authentication is used.
- Never expose the owner secret or production API keys in client code or Git.
- Do not enable memory storage in Vercel production. Missing Upstash configuration intentionally returns 503.
- User payloads and generated output are not stored by the usage meter. The recent activity list stores tool identifiers and timestamps only.

## Known boundaries

This is not a multi-tenant account management system with verified email, password reset, billing, role-based teams or support workflow. Public key issuance is anonymous and network-limited. Before selling paid plans or issuing keys at larger scale, add verified developer identities, key rotation, abuse monitoring, plan entitlements and an appropriate privacy notice.
