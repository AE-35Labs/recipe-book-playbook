ALTER TABLE recipes ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS cook_events (event_id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE, cooked_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cook_events_recipe ON cook_events(recipe_id,cooked_at);
