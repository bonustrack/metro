ALTER TABLE "item_grants" ADD COLUMN IF NOT EXISTS "machine" text REFERENCES "agents"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "item_grants" DROP CONSTRAINT IF EXISTS "item_grants_item_check";
--> statement-breakpoint
ALTER TABLE "item_grants" ADD CONSTRAINT "item_grants_item_check" CHECK (num_nonnulls("connector", "skill", "store", "machine") + (CASE WHEN "gateway" THEN 1 ELSE 0 END) = 1);
--> statement-breakpoint
DROP INDEX IF EXISTS "item_grants_subject_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_grants_subject_idx" ON "item_grants" USING btree ("owner", coalesce("connector", ''), coalesce("skill", ''), coalesce("store", ''), coalesce("machine", ''), "gateway", coalesce("role", ''), coalesce("member", ''));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_machine_idx" ON "item_grants" USING btree ("machine");
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "machine", "role", "created_by", "created_at")
SELECT substr(md5('grant:machine:' || a."id"), 1, 11), a."owner", a."id", r."id", 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "agents" a JOIN "roles" r ON r."owner" = a."owner" AND r."builtin" = 'everyone'
WHERE a."kind" = 'box'
ON CONFLICT DO NOTHING;
