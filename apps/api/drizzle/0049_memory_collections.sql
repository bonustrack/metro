INSERT INTO "memory_stores" ("id", "owner", "name", "slug", "description", "created_at", "created_by")
SELECT c."id", c."owner", c."name",
	CASE WHEN EXISTS (SELECT 1 FROM "memory_stores" s WHERE s."owner" = c."owner" AND s."slug" = c."slug") THEN c."slug" || '-' || substr(md5(c."id"), 1, 4) ELSE c."slug" END,
	'', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 'metro'
FROM (
	SELECT a."id", a."owner",
		left(coalesce(nullif(btrim(regexp_replace(a."name", '[[:cntrl:]]', ' ', 'g')), ''), a."slug", a."host", 'Agent'), 55) || '''s memory' AS "name",
		CASE WHEN a."slug" ~ '^[a-z0-9]([a-z0-9-]{0,33}[a-z0-9])?$' THEN a."slug" ELSE 'agent-' || substr(md5(a."id"), 1, 8) END AS "slug"
	FROM "agents" a
	WHERE EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = a."owner")
		AND NOT EXISTS (SELECT 1 FROM "memory_stores" s WHERE s."id" = a."id")
) c;
--> statement-breakpoint
INSERT INTO "memory_store_agents" ("store", "agent", "policy", "created_at", "created_by")
SELECT a."id", a."id", '{}', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 'metro'
FROM "agents" a JOIN "memory_stores" s ON s."id" = a."id" AND s."owner" = a."owner"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE "memory_notes" DROP CONSTRAINT IF EXISTS "memory_notes_space_check";
--> statement-breakpoint
UPDATE "memory_notes" SET "store" = "agent" WHERE "agent" IS NOT NULL AND "store" IS NULL;
--> statement-breakpoint
ALTER TABLE "memory_notes" ADD CONSTRAINT "memory_notes_collection_check" CHECK ("store" IS NOT NULL AND ("agent" IS NULL OR "agent" = "store"));
--> statement-breakpoint
DO $$
DECLARE held text;
BEGIN
	FOR held IN
		SELECT c.conname FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
		WHERE c.conrelid = 'memory_notes'::regclass AND c.contype = 'f' AND a.attname = 'agent'
	LOOP
		EXECUTE format('ALTER TABLE "memory_notes" DROP CONSTRAINT %I', held);
	END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "memory_notes" ADD CONSTRAINT "memory_notes_agent_fkey" FOREIGN KEY ("agent") REFERENCES "agents"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "memory_notes_fill_store"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."store" IS NULL AND NEW."agent" IS NOT NULL THEN
		NEW."store" := NEW."agent";
		IF NOT EXISTS (SELECT 1 FROM "memory_stores" s WHERE s."id" = NEW."agent") THEN
			INSERT INTO "memory_stores" ("id", "owner", "name", "slug", "description", "created_at", "created_by")
			SELECT a."id", a."owner",
				left(coalesce(nullif(btrim(regexp_replace(a."name", '[[:cntrl:]]', ' ', 'g')), ''), a."slug", a."host", 'Agent'), 55) || '''s memory',
				'agent-' || substr(md5(a."id"), 1, 8) || '-' || substr(md5(clock_timestamp()::text), 1, 4),
				'', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 'metro'
			FROM "agents" a WHERE a."id" = NEW."agent" AND EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = a."owner")
			ON CONFLICT DO NOTHING;
			INSERT INTO "memory_store_agents" ("store", "agent", "policy", "created_at", "created_by")
			SELECT s."id", s."id", '{}', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 'metro' FROM "memory_stores" s WHERE s."id" = NEW."agent"
			ON CONFLICT DO NOTHING;
		END IF;
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "memory_notes_fill_store" ON "memory_notes";
--> statement-breakpoint
CREATE TRIGGER "memory_notes_fill_store" BEFORE INSERT ON "memory_notes" FOR EACH ROW EXECUTE FUNCTION "memory_notes_fill_store"();
