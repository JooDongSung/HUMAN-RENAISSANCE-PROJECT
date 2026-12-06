PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS evidence (
 id TEXT PRIMARY KEY, provider TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL,
 source_url TEXT, published_date TEXT, record_type TEXT NOT NULL, raw_metadata_json TEXT NOT NULL,
 collected_at TEXT NOT NULL, UNIQUE(provider,external_id)
);
CREATE TABLE IF NOT EXISTS ai_events (
 id TEXT PRIMARY KEY, event_type TEXT NOT NULL, model TEXT NOT NULL, action TEXT, outcome TEXT,
 summary TEXT, risk_indicators TEXT, severity TEXT NOT NULL, occurred_at TEXT NOT NULL,
 source_system TEXT NOT NULL, payload_sha256 TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts (
 id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES ai_events(id),
 level TEXT NOT NULL CHECK(level IN ('CRITICAL','HIGH','MEDIUM')),
 reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('OPEN','ACKNOWLEDGED','RESOLVED','REJECTED')),
 review_note TEXT, reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_records (
 id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
 object_type TEXT NOT NULL, object_id TEXT NOT NULL, details_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_provider_date ON evidence(provider,published_date);
CREATE INDEX IF NOT EXISTS idx_events_created ON ai_events(created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_status_created ON alerts(status,created_at);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_records(created_at);
