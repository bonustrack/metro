CREATE TABLE IF NOT EXISTS "chat_views" (
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"user_id" text NOT NULL,
	"group_by" text,
	"updated_at" bigint NOT NULL,
	PRIMARY KEY ("owner", "user_id"),
	CONSTRAINT "chat_views_group_by_check" CHECK ("group_by" IS NULL OR "group_by" IN ('project', 'status', 'label'))
);
