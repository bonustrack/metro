CREATE UNIQUE INDEX IF NOT EXISTS "memory_reads_agent_idx" ON "memory_reads" USING btree ("agent", "note", "day");
--> statement-breakpoint
ALTER TABLE "memory_reads" DROP CONSTRAINT IF EXISTS "memory_reads_pkey";
--> statement-breakpoint
ALTER TABLE "memory_reads" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "memory_reads" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "memory_reads" ADD CONSTRAINT "memory_reads_reader_check" CHECK (num_nonnulls("agent", "user_id") = 1);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_reads_user_idx" ON "memory_reads" USING btree ("user_id", "note", "day");
