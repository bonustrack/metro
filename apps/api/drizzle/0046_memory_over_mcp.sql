ALTER TABLE "memory_revisions" ADD COLUMN IF NOT EXISTS "origin" text;
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD COLUMN IF NOT EXISTS "token" text;
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD COLUMN IF NOT EXISTS "thread" text;
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD CONSTRAINT "memory_revisions_origin_check" CHECK (CASE "origin" WHEN 'key' THEN "token" IS NOT NULL AND "kind" <> 'person' WHEN 'box' THEN "token" IS NULL AND "kind" <> 'person' ELSE "origin" IS NULL AND "token" IS NULL AND "thread" IS NULL END);
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD CONSTRAINT "memory_revisions_thread_check" CHECK ("thread" IS NULL OR "thread" IN ('main', 'worker', 'chat'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memory_reads" (
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"note" text NOT NULL,
	"day" text NOT NULL,
	"reads" integer NOT NULL,
	"last_at" bigint NOT NULL,
	PRIMARY KEY ("agent", "note", "day"),
	CONSTRAINT "memory_reads_day_check" CHECK ("day" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
	CONSTRAINT "memory_reads_counts_check" CHECK ("reads" >= 1 AND "last_at" >= 0)
);
--> statement-breakpoint
ALTER TABLE "agent_tokens" DROP CONSTRAINT IF EXISTS "agent_tokens_scopes_check";
--> statement-breakpoint
ALTER TABLE "agent_tokens" ADD CONSTRAINT "agent_tokens_scopes_check" CHECK (cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['connectors', 'gateway', 'memory']::text[]);
