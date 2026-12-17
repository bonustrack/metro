ALTER TABLE "chat_views" ADD COLUMN IF NOT EXISTS "sort_by" text;
--> statement-breakpoint
ALTER TABLE "chat_views" ADD COLUMN IF NOT EXISTS "sort_dir" text;
--> statement-breakpoint
ALTER TABLE "chat_views" ADD CONSTRAINT "chat_views_sort_by_check" CHECK ("sort_by" IS NULL OR "sort_by" IN ('status', 'created', 'updated', 'priority'));
--> statement-breakpoint
ALTER TABLE "chat_views" ADD CONSTRAINT "chat_views_sort_dir_check" CHECK ("sort_dir" IS NULL OR "sort_dir" IN ('asc', 'desc'));
