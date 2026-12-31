ALTER TABLE "chats"
	ALTER COLUMN "agent" DROP NOT NULL,
	ADD COLUMN IF NOT EXISTS "budget" bigint,
	ADD COLUMN IF NOT EXISTS "stopped_seq" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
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
CREATE TABLE IF NOT EXISTS "chat_notes" (
	"chat" text PRIMARY KEY NOT NULL,
	"body" text NOT NULL,
	"revision" integer NOT NULL,
	"agent" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "chat_notes_chat_chats_id_fk" FOREIGN KEY ("chat") REFERENCES "chats"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "chat_agents_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO "chat_agents" ("chat", "agent", "added_by", "added_at", "session", "sessions", "workers_until")
	VALUES (NEW."id", NEW."agent", NEW."created_by", NEW."created_at", NEW."session", NEW."sessions", NEW."workers_until")
	ON CONFLICT ("chat", "agent") DO UPDATE SET "session" = excluded."session", "sessions" = excluded."sessions", "workers_until" = excluded."workers_until";
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "chats_agent_keep" AFTER INSERT OR UPDATE OF "session", "sessions", "workers_until" ON "chats" FOR EACH ROW WHEN (NEW."agent" IS NOT NULL) EXECUTE FUNCTION "chat_agents_keep"();
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
INSERT INTO "chat_agents" ("chat", "agent", "added_by", "added_at", "session", "sessions", "workers_until")
SELECT "id", "agent", "created_by", "created_at", "session", "sessions", "workers_until" FROM "chats" WHERE "agent" IS NOT NULL ORDER BY "id" FOR KEY SHARE
ON CONFLICT ("chat", "agent") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "chat_messages"
	ADD COLUMN IF NOT EXISTS "agent" text,
	ADD COLUMN IF NOT EXISTS "for_user" text,
	ADD COLUMN IF NOT EXISTS "asked" jsonb;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "chat_messages_sign"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	NEW."agent" := (SELECT "agent" FROM "chat_agents" WHERE "chat" = NEW."chat" ORDER BY "added_at", "agent" LIMIT 1);
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "chat_messages_signed" BEFORE INSERT ON "chat_messages" FOR EACH ROW WHEN (NEW."role" = 'assistant' AND NEW."agent" IS NULL) EXECUTE FUNCTION "chat_messages_sign"();
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "chat_messages_reply_agent_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY "chat_messages_reply_agent_idx" ON "chat_messages" USING btree ("chat", "reply_to", coalesce("agent", ''));
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "chat_messages_reply_idx";
--> statement-breakpoint
BEGIN;
