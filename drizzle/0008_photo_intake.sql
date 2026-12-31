ALTER TABLE recipe_intake ADD COLUMN kind TEXT NOT NULL DEFAULT 'url';
--> statement-breakpoint
ALTER TABLE recipe_intake ADD COLUMN source_note TEXT;
--> statement-breakpoint
ALTER TABLE recipe_intake ADD COLUMN page_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS recipe_intake_photos (
  submission_id TEXT NOT NULL REFERENCES recipe_intake(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY(submission_id,page)
);
--> statement-breakpoint
ALTER TABLE recipe_intake ADD COLUMN requester_session TEXT;
