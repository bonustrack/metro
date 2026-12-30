ALTER TABLE "item_grants" ADD COLUMN IF NOT EXISTS "agent" text REFERENCES "agents"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "item_grants" DROP CONSTRAINT IF EXISTS "item_grants_item_check";
--> statement-breakpoint
ALTER TABLE "item_grants" ADD CONSTRAINT "item_grants_item_check" CHECK (num_nonnulls("connector", "skill", "store", "machine", "agent") + (CASE WHEN "gateway" THEN 1 ELSE 0 END) = 1);
--> statement-breakpoint
DROP INDEX IF EXISTS "item_grants_subject_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_grants_subject_idx" ON "item_grants" USING btree ("owner", coalesce("connector", ''), coalesce("skill", ''), coalesce("store", ''), coalesce("machine", ''), coalesce("agent", ''), "gateway", coalesce("role", ''), coalesce("member", ''));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_agent_idx" ON "item_grants" USING btree ("agent");
--> statement-breakpoint
ALTER TABLE "routines" DROP CONSTRAINT IF EXISTS "routines_paused_check";
--> statement-breakpoint
ALTER TABLE "routines" ADD CONSTRAINT "routines_paused_check" CHECK ("paused" IS NULL OR "paused" IN ('maker_left', 'no_server', 'no_access'));
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "agent", "role", "created_by", "created_at")
SELECT substr(md5('grant:agent:' || a."id"), 1, 11), a."owner", a."id", r."id", 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "agents" a JOIN "roles" r ON r."owner" = a."owner" AND r."builtin" = 'everyone'
ON CONFLICT DO NOTHING;
