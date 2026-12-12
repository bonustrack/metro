ALTER TABLE "agent_sessions" ADD COLUMN IF NOT EXISTS "started_at" bigint;
--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN IF NOT EXISTS "last_at" bigint;
