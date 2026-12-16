ALTER TABLE "chat_reads" ADD COLUMN IF NOT EXISTS "place" text;
--> statement-breakpoint
ALTER TABLE "chat_reads" ADD COLUMN IF NOT EXISTS "place_part" integer DEFAULT 0 NOT NULL;
