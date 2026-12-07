CREATE TABLE IF NOT EXISTS "memory_stores" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "memory_stores_name_check" CHECK (char_length("name") BETWEEN 1 AND 64),
	CONSTRAINT "memory_stores_slug_check" CHECK ("slug" ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
	CONSTRAINT "memory_stores_description_check" CHECK (char_length("description") <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_stores_slug_idx" ON "memory_stores" USING btree ("owner", "slug");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memory_store_agents" (
	"store" text NOT NULL REFERENCES "memory_stores"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"policy" text DEFAULT '{}' NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text NOT NULL,
	PRIMARY KEY ("store", "agent")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memory_store_agents_agent_idx" ON "memory_store_agents" USING btree ("agent");
--> statement-breakpoint
ALTER TABLE "memory_notes" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "memory_notes" ADD COLUMN IF NOT EXISTS "store" text REFERENCES "memory_stores"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "memory_notes" ADD CONSTRAINT "memory_notes_space_check" CHECK (num_nonnulls("agent", "store") = 1);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_notes_store_path_idx" ON "memory_notes" USING btree ("store", "path_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_notes_store_seq_idx" ON "memory_notes" USING btree ("store", "seq");
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD COLUMN IF NOT EXISTS "agent" text;
--> statement-breakpoint
ALTER TABLE "memory_revisions" ADD CONSTRAINT "memory_revisions_agent_check" CHECK ("agent" IS NULL OR "origin" IS NOT NULL);
