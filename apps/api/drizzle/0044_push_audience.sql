ALTER TABLE "push_outbox" ADD COLUMN IF NOT EXISTS "audience" text;
--> statement-breakpoint
ALTER TABLE "push_outbox" DROP CONSTRAINT IF EXISTS "push_outbox_audience_check";
--> statement-breakpoint
ALTER TABLE "push_outbox" ADD CONSTRAINT "push_outbox_audience_check" CHECK ("audience" IS NULL OR char_length("audience") BETWEEN 2 AND 2048);
