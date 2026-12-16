ALTER TABLE "chat_messages" DROP CONSTRAINT IF EXISTS "chat_messages_role_check";
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_role_check" CHECK (("role" = 'user' AND "author" IS NOT NULL AND "reply_to" IS NULL) OR ("role" = 'assistant' AND "author" IS NULL) OR ("role" = 'event' AND "reply_to" IS NULL) OR ("role" = 'aside' AND "author" IS NOT NULL AND "reply_to" IS NULL)) NOT VALID;
