CREATE TABLE IF NOT EXISTS "chat_agents" (
	"chat" text NOT NULL,
	"agent" text NOT NULL,
	"added_by" text NOT NULL,
	"added_at" bigint NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"session" text,
	"sessions" text,
	"workers_until" bigint,
	"wake_at" bigint,
	"run" text,
	"run_seq" integer,
	"run_for" text,
	"rechecks" integer DEFAULT 0 NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "chat_agents_chat_agent_pk" PRIMARY KEY("chat","agent"),
	CONSTRAINT "chat_agents_chat_chats_id_fk" FOREIGN KEY ("chat") REFERENCES "chats"("id") ON DELETE cascade,
	CONSTRAINT "chat_agents_agent_agents_id_fk" FOREIGN KEY ("agent") REFERENCES "agents"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_agents_agent_idx" ON "chat_agents" USING btree ("agent");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_agents_wake_idx" ON "chat_agents" USING btree ("wake_at") WHERE "wake_at" IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "chat_agents_add_first"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO "chat_agents" ("chat", "agent", "added_by", "added_at", "session", "sessions", "workers_until")
	VALUES (NEW."id", NEW."agent", NEW."created_by", NEW."created_at", NEW."session", NEW."sessions", NEW."workers_until")
	ON CONFLICT ("chat", "agent") DO NOTHING;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "chat_agents_follow"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	UPDATE "chat_agents" SET "session" = NEW."session", "sessions" = NEW."sessions", "workers_until" = NEW."workers_until"
	WHERE "chat" = NEW."id" AND "agent" = NEW."agent";
	RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chats_first_agent" ON "chats";
--> statement-breakpoint
CREATE TRIGGER "chats_first_agent" AFTER INSERT ON "chats" FOR EACH ROW WHEN (NEW."agent" IS NOT NULL) EXECUTE FUNCTION "chat_agents_add_first"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chats_agent_follow" ON "chats";
--> statement-breakpoint
CREATE TRIGGER "chats_agent_follow" AFTER UPDATE OF "session", "sessions", "workers_until" ON "chats" FOR EACH ROW EXECUTE FUNCTION "chat_agents_follow"();
--> statement-breakpoint
INSERT INTO "chat_agents" ("chat", "agent", "added_by", "added_at", "cursor", "session", "sessions", "workers_until")
SELECT "c"."id", "c"."agent", "c"."created_by", "c"."created_at", coalesce("m"."seq", 0), "c"."session", "c"."sessions", "c"."workers_until"
FROM "chats" AS "c"
LEFT JOIN (SELECT "chat", max("seq") AS "seq" FROM "chat_messages" WHERE "role" = 'user' GROUP BY "chat") AS "m" ON "m"."chat" = "c"."id"
ON CONFLICT ("chat", "agent") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "agent" text;
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "for_user" text;
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "asked" jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chat_messages_reply_agent_idx" ON "chat_messages" USING btree ("chat", "reply_to", coalesce("agent", ''));
--> statement-breakpoint
DROP INDEX IF EXISTS "chat_messages_reply_idx";
--> statement-breakpoint
ALTER TABLE "chats" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "budget" bigint;
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "stopped_seq" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_notes" (
	"chat" text PRIMARY KEY NOT NULL,
	"body" text NOT NULL,
	"revision" integer NOT NULL,
	"agent" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "chat_notes_chat_chats_id_fk" FOREIGN KEY ("chat") REFERENCES "chats"("id") ON DELETE cascade
);
