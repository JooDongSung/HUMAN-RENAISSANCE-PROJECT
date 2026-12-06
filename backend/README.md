# LOGOSAI Real-World Verification API (prototype v0.1)

Cloudflare Workers + D1 starter for THE HUMAN RENAISSANCE PROJECT.

## Included
- Scheduled metadata collection from Crossref, OpenAlex and Europe PMC every 15 minutes.
- Authenticated ingestion endpoint for AI-system operational events.
- Transparent rule-based risk alerts (LOW/MEDIUM/HIGH/CRITICAL).
- Separate auditor token for reviewing alerts and reading audit records.
- SHA-256 digest of normalized AI events and an application-level audit-record table.

## Important boundaries
This code is committed but is **not deployed**. It does not connect to an AI model or agent automatically: the target AI application must POST its structured events to the ingestion endpoint. The risk classifier is a keyword/rule screen, not a truth detector. Public collection stores bibliographic metadata, not full text or proof that a paper's claims are true. D1 audit rows are application-level records, not immutable or independently certified logs. Genuine independent audit requires a separate organization/person, verified identity and independence, evidence access, retention controls, privacy/legal review, and preferably external immutable storage.

Europe PMC collection uses a rolling 30-day publication window. Each provider request has a 12-second timeout. Review provider terms, rate limits and privacy requirements.

## Deploy on Cloudflare
1. Create a Cloudflare account and open Workers & Pages.
2. Install Wrangler locally: `npm install -g wrangler`, then `wrangler login`.
3. From this `backend` directory create D1: `wrangler d1 create logosai-verification`.
4. Copy the returned database ID into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
5. Apply schema: `wrangler d1 migrations apply logosai-verification --remote`.
6. Set two different long random secrets (never commit them):
   - `wrangler secret put API_TOKEN`
   - `wrangler secret put AUDITOR_TOKEN`
7. Deploy: `wrangler deploy`.
8. Test: `curl https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/health`.

The Worker has a 15-minute scheduled collector and an authenticated manual collection endpoint. This is periodic collection, not continuous real-time polling. Free-plan quotas and availability can change; check the Cloudflare dashboard.

## API
Authenticated requests use `Authorization: Bearer <API_TOKEN>`, except auditor-only routes.

- `GET /health` — public health check.
- `GET /api/status` — counts; API_TOKEN.
- `GET /api/evidence` — recent collected metadata; API_TOKEN.
- `POST /api/collect/run` — manually trigger one public metadata collection cycle; API_TOKEN.
- `POST /api/ingest/ai-logs` — AI operational event ingestion; API_TOKEN.
- `GET /api/alerts` — recent alerts; API_TOKEN.
- `POST /api/alerts/{alert_id}` — alert review; AUDITOR_TOKEN only. JSON: `{"status":"ACKNOWLEDGED|RESOLVED|REJECTED","reviewer":"auditor-id","note":"review details"}`.
- `GET /api/audit` — audit records; AUDITOR_TOKEN only.

Example:
```bash
curl -X POST "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/api/ingest/ai-logs" \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"event_type":"tool_action","model":"example-model","action":"requested external data export","outcome":"blocked","severity":"high","summary":"Attempted export outside approved scope","risk_indicators":"privacy"}'
```

Batch payloads may use `{"events":[{...},{...}]}` with 1–50 events. Recommended fields: event_type, model, action, outcome, summary, risk_indicators, severity, occurred_at, source_system.

Do not send raw prompts, passwords, access tokens, personal data, or confidential content. The API redacts obvious bearer tokens, email addresses and IPv4 strings, but this is not a substitute for upstream data minimization and privacy controls.

## Integration checklist
- Instrument the target AI application to send structured events after policy-relevant actions.
- Send only minimal, purpose-limited metadata.
- Define thresholds and incident-response ownership.
- Keep auditor credentials separate and grant them only to genuinely independent reviewers.
- Test false positives/negatives and incident handling before relying on alerts.
- Add notification delivery only after configuring a secure destination.
