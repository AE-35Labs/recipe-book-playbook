CREATE TABLE IF NOT EXISTS recipe_support_failures (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  correlation TEXT,
  report TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'new' CHECK(state IN ('new','reviewed','attention','recovered','test')),
  handled_at TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS recipe_support_pending ON recipe_support_failures(state,occurred_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS recipe_support_correlation ON recipe_support_failures(correlation);
