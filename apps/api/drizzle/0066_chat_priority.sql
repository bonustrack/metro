ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "priority" text;
--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_priority_check" CHECK ("priority" IS NULL OR "priority" IN ('Urgent', 'High', 'Medium', 'Low'));
--> statement-breakpoint
ALTER TABLE "chat_views" DROP CONSTRAINT IF EXISTS "chat_views_group_by_check";
--> statement-breakpoint
ALTER TABLE "chat_views" ADD CONSTRAINT "chat_views_group_by_check" CHECK ("group_by" IS NULL OR "group_by" IN ('project', 'status', 'priority', 'label'));
