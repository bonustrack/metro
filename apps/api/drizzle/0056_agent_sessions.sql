CREATE TABLE IF NOT EXISTS "agent_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"session" text NOT NULL,
	"kind" text NOT NULL,
	"chat" text,
	"parent" text REFERENCES "agent_sessions"("id") ON DELETE CASCADE,
	"path" text NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"compact_at" bigint,
	"title" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	CONSTRAINT "agent_sessions_kind_check" CHECK ("kind" IN ('main', 'chat', 'other', 'worker', 'file')),
	CONSTRAINT "agent_sessions_parent_check" CHECK (("kind" IN ('worker', 'file')) = ("parent" IS NOT NULL)),
	CONSTRAINT "agent_sessions_size_check" CHECK ("size" >= 0 AND ("deleted_at" IS NULL OR "size" = 0)),
	CONSTRAINT "agent_sessions_compact_check" CHECK ("compact_at" IS NULL OR ("compact_at" >= 0 AND "compact_at" < "size"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_sessions_path_idx" ON "agent_sessions" USING btree ("agent", "path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_sessions_updated_idx" ON "agent_sessions" USING btree ("agent", "updated_at" DESC, "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_sessions_session_idx" ON "agent_sessions" USING btree ("agent", "session");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_sessions_chat_idx" ON "agent_sessions" USING btree ("chat") WHERE "chat" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_sessions_parent_idx" ON "agent_sessions" USING btree ("parent") WHERE "parent" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "session_chunks" (
	"session" text NOT NULL REFERENCES "agent_sessions"("id") ON DELETE CASCADE,
	"seq" integer NOT NULL,
	"start" bigint NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"body" text NOT NULL,
	"at" bigint NOT NULL,
	PRIMARY KEY ("session", "seq"),
	CONSTRAINT "session_chunks_seq_check" CHECK ("seq" >= 0 AND "start" >= 0),
	CONSTRAINT "session_chunks_bytes_check" CHECK ("bytes" > 0 AND "bytes" <= 1048576)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_ledgers" (
	"agent" text PRIMARY KEY NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"ledger" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "session" text;
