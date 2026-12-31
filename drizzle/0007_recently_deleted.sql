ALTER TABLE recipes ADD COLUMN deleted_at TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS recipes_deleted ON recipes(deleted_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS deleted_recipe_keys (key TEXT PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_photo_cleanup (photo_key TEXT PRIMARY KEY);
