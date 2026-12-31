CREATE TABLE IF NOT EXISTS recipe_intake_config (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  webhook_url TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  iv TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_intake (
  id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  actor TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','dispatched','processing','completed','failed')),
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
  detail TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS recipe_intake_status ON recipe_intake(status,updated_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS recipe_intake_active_url ON recipe_intake(source_url) WHERE status IN ('queued','dispatched','processing');
