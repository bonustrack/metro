ALTER TABLE "model_calls" ADD COLUMN IF NOT EXISTS "chat" text;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD COLUMN IF NOT EXISTS "worker" text;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD COLUMN IF NOT EXISTS "parent" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_calls_chat_idx" ON "model_calls" USING btree ("owner", "chat") WHERE "chat" IS NOT NULL;
