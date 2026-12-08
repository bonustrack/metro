DROP TRIGGER IF EXISTS "memory_notes_fill_store" ON "memory_notes";
--> statement-breakpoint
DROP FUNCTION IF EXISTS "memory_notes_fill_store"();
--> statement-breakpoint
ALTER TABLE "memory_notes" DROP CONSTRAINT IF EXISTS "memory_notes_collection_check";
--> statement-breakpoint
ALTER TABLE "memory_notes" DROP COLUMN IF EXISTS "agent";
--> statement-breakpoint
ALTER TABLE "memory_notes" ALTER COLUMN "store" SET NOT NULL;
