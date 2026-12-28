CREATE TABLE IF NOT EXISTS "chat_workers" (
	"id" text PRIMARY KEY NOT NULL,
	"chat" text NOT NULL REFERENCES "chats"("id") ON DELETE cascade,
	"facts" text NOT NULL,
	"reply" text NOT NULL,
	"state" text NOT NULL,
	"started_at" bigint NOT NULL,
	"ended_at" bigint
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_workers_chat_idx" ON "chat_workers" USING btree ("chat","started_at");
