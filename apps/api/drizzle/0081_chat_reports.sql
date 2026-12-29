CREATE TABLE IF NOT EXISTS "chat_reports" (
  "id" text PRIMARY KEY NOT NULL,
  "owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "chat" text NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "message" text NOT NULL,
  "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "reason" text NOT NULL,
  "body" text NOT NULL,
  "at" bigint NOT NULL,
  CONSTRAINT "chat_reports_reason_check" CHECK ("reason" IN ('offensive', 'sexual', 'dangerous', 'other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chat_reports_once_idx" ON "chat_reports" ("message", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_reports_at_idx" ON "chat_reports" ("at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_reports_owner_idx" ON "chat_reports" ("owner");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_reports_chat_idx" ON "chat_reports" ("chat");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_reports_user_idx" ON "chat_reports" ("user_id");
