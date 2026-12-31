CREATE TABLE IF NOT EXISTS tag_catalog (tag TEXT PRIMARY KEY);
--> statement-breakpoint
INSERT OR IGNORE INTO tag_catalog(tag) SELECT DISTINCT t.value FROM recipes r,json_each(r.document,'$.tags') t WHERE t.type='text';
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipe_tags_insert AFTER INSERT ON recipes BEGIN
  INSERT OR IGNORE INTO tag_catalog(tag) SELECT value FROM json_each(NEW.document,'$.tags') WHERE type='text';
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS recipe_tags_update AFTER UPDATE OF document ON recipes BEGIN
  INSERT OR IGNORE INTO tag_catalog(tag) SELECT value FROM json_each(NEW.document,'$.tags') WHERE type='text';
END;
