CREATE TABLE IF NOT EXISTS "chat_tags" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"created_by" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "chat_tags_kind_check" CHECK ("kind" IN ('project', 'status', 'label'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chat_tags_name_idx" ON "chat_tags" USING btree ("owner", "kind", lower("name"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_labels" (
	"chat" text NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
	"tag" text NOT NULL REFERENCES "chat_tags"("id") ON DELETE CASCADE,
	"added_at" bigint NOT NULL,
	PRIMARY KEY ("chat", "tag")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_labels_tag_idx" ON "chat_labels" USING btree ("tag");
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "project" text REFERENCES "chat_tags"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "status" text REFERENCES "chat_tags"("id") ON DELETE SET NULL;
