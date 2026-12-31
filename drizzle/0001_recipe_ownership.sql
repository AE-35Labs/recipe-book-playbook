ALTER TABLE recipes ADD COLUMN created_by TEXT NOT NULL DEFAULT 'owner';
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'owner';
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN actor_id TEXT NOT NULL DEFAULT 'owner';
