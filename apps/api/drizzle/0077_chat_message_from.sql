ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "from_chat" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "hops" integer;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_messages_from_idx" ON "chat_messages" USING btree ("from_chat","at") WHERE "chat_messages"."from_chat" is not null;
