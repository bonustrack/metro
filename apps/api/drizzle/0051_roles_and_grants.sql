CREATE TABLE IF NOT EXISTS "roles" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"builtin" text,
	"created_by" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "roles_name_check" CHECK (char_length("name") BETWEEN 1 AND 64),
	CONSTRAINT "roles_builtin_check" CHECK ("builtin" IS NULL OR "builtin" = 'everyone')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "roles_owner_idx" ON "roles" USING btree ("owner");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "roles_owner_name_idx" ON "roles" USING btree ("owner", lower("name"));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "roles_owner_builtin_idx" ON "roles" USING btree ("owner", "builtin") WHERE "builtin" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "role_members" (
	"role" text NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
	"membership" text NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
	"added_by" text,
	"added_at" bigint NOT NULL,
	PRIMARY KEY ("role", "membership")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_members_membership_idx" ON "role_members" USING btree ("membership");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"connector" text REFERENCES "connectors"("id") ON DELETE CASCADE,
	"skill" text REFERENCES "skills"("id") ON DELETE CASCADE,
	"store" text REFERENCES "memory_stores"("id") ON DELETE CASCADE,
	"gateway" boolean DEFAULT false NOT NULL,
	"role" text REFERENCES "roles"("id") ON DELETE CASCADE,
	"member" text REFERENCES "memberships"("id") ON DELETE CASCADE,
	"policy" text,
	"created_by" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "item_grants_item_check" CHECK (num_nonnulls("connector", "skill", "store") + (CASE WHEN "gateway" THEN 1 ELSE 0 END) = 1),
	CONSTRAINT "item_grants_subject_check" CHECK (num_nonnulls("role", "member") = 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_owner_idx" ON "item_grants" USING btree ("owner");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_grants_subject_idx" ON "item_grants" USING btree ("owner", coalesce("connector", ''), coalesce("skill", ''), coalesce("store", ''), "gateway", coalesce("role", ''), coalesce("member", ''));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_role_idx" ON "item_grants" USING btree ("role");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_member_idx" ON "item_grants" USING btree ("member");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_connector_idx" ON "item_grants" USING btree ("connector");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_skill_idx" ON "item_grants" USING btree ("skill");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_grants_store_idx" ON "item_grants" USING btree ("store");
--> statement-breakpoint
INSERT INTO "roles" ("id", "owner", "name", "builtin", "created_by", "created_at", "updated_at")
SELECT 'role_' || upper(substr(md5('everyone:' || o."id"), 1, 26)), o."id", 'Everyone', 'everyone', 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "organizations" o
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "connector", "role", "policy", "created_by", "created_at")
SELECT substr(md5('grant:connector:' || c."id"), 1, 11), c."owner", c."id", r."id", '{}', 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "connectors" c JOIN "roles" r ON r."owner" = c."owner" AND r."builtin" = 'everyone'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "skill", "role", "created_by", "created_at")
SELECT substr(md5('grant:skill:' || s."id"), 1, 11), s."owner", s."id", r."id", 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "skills" s JOIN "roles" r ON r."owner" = s."owner" AND r."builtin" = 'everyone'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "store", "role", "policy", "created_by", "created_at")
SELECT substr(md5('grant:memory:' || m."id"), 1, 11), m."owner", m."id", r."id", '{}', 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "memory_stores" m JOIN "roles" r ON r."owner" = m."owner" AND r."builtin" = 'everyone'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "item_grants" ("id", "owner", "gateway", "role", "created_by", "created_at")
SELECT substr(md5('grant:gateway:' || r."owner"), 1, 11), r."owner", true, r."id", 'metro', (extract(epoch FROM clock_timestamp()) * 1000)::bigint
FROM "roles" r WHERE r."builtin" = 'everyone'
ON CONFLICT DO NOTHING;
