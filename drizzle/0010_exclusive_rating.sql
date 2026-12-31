-- Prefer the newer explicit dislike if both legacy flags were set.
UPDATE recipes SET favorite=0 WHERE favorite=1 AND disliked=1;
--> statement-breakpoint
CREATE TRIGGER recipe_rating_exclusive_update BEFORE UPDATE OF favorite, disliked ON recipes
WHEN NEW.favorite=1 AND NEW.disliked=1
BEGIN SELECT RAISE(ABORT, 'Recipe rating must be exclusive'); END;
--> statement-breakpoint
CREATE TRIGGER recipe_rating_exclusive_insert BEFORE INSERT ON recipes
WHEN NEW.favorite=1 AND NEW.disliked=1
BEGIN SELECT RAISE(ABORT, 'Recipe rating must be exclusive'); END;
