ALTER TABLE recipe_intake ADD COLUMN options_json TEXT;
--> statement-breakpoint
ALTER TABLE recipe_intake ADD COLUMN selection_json TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_source_items (
  source_url TEXT NOT NULL,
  item_key TEXT NOT NULL,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  PRIMARY KEY(source_url,item_key),
  UNIQUE(recipe_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_intake_results (
  submission_id TEXT NOT NULL REFERENCES recipe_intake(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
  failure_code TEXT,
  PRIMARY KEY(submission_id,item_key)
);
