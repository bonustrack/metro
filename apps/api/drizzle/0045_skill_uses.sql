CREATE TABLE IF NOT EXISTS "skill_uses" (
	"id" text COLLATE "C" PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"agent" text NOT NULL,
	"agent_name" text,
	"skill" text NOT NULL,
	"skill_name" text NOT NULL,
	"revision" integer NOT NULL,
	"origin" text NOT NULL,
	"token" text,
	"thread" text,
	"by" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "skill_uses_origin_check" CHECK (("origin" = 'box' AND "token" IS NULL) OR ("origin" = 'key' AND "token" IS NOT NULL)),
	CONSTRAINT "skill_uses_thread_check" CHECK ("thread" IS NULL OR "thread" IN ('main', 'worker', 'chat')),
	CONSTRAINT "skill_uses_by_check" CHECK ("by" IN ('model', 'person')),
	CONSTRAINT "skill_uses_agent_name_check" CHECK (char_length("agent_name") <= 256),
	CONSTRAINT "skill_uses_skill_name_check" CHECK (char_length("skill_name") BETWEEN 1 AND 64),
	CONSTRAINT "skill_uses_revision_check" CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_uses_owner_at_idx" ON "skill_uses" USING btree ("owner", "at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_uses_owner_skill_at_idx" ON "skill_uses" USING btree ("owner", "skill", "at" DESC);
