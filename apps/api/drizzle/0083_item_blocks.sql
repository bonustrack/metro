CREATE TABLE IF NOT EXISTS "item_blocks" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"connector" text REFERENCES "connectors"("id") ON DELETE CASCADE,
	"skill" text REFERENCES "skills"("id") ON DELETE CASCADE,
	"store" text REFERENCES "memory_stores"("id") ON DELETE CASCADE,
	"machine" text REFERENCES "agents"("id") ON DELETE CASCADE,
	"agent" text REFERENCES "agents"("id") ON DELETE CASCADE,
	"gateway" boolean DEFAULT false NOT NULL,
	"member" text NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
	"created_by" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "item_blocks_item_check" CHECK (num_nonnulls("connector", "skill", "store", "machine", "agent") + (CASE WHEN "gateway" THEN 1 ELSE 0 END) = 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_blocks_member_idx" ON "item_blocks" USING btree ("member", coalesce("connector", ''), coalesce("skill", ''), coalesce("store", ''), coalesce("machine", ''), coalesce("agent", ''), "gateway");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_blocks_owner_idx" ON "item_blocks" USING btree ("owner");
