ALTER TABLE recipe_intake ADD COLUMN reviewed_at TEXT;
--> statement-breakpoint
-- Existing completed requests with post-create edits were already reviewed under the old UI.
UPDATE recipe_intake
SET reviewed_at=(SELECT r.updated_at FROM recipes r WHERE r.id=recipe_intake.recipe_id)
WHERE status='completed' AND recipe_id IN (SELECT id FROM recipes WHERE revision>1);
