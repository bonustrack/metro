ALTER TABLE "chat_reads" ADD COLUMN IF NOT EXISTS "unread" boolean DEFAULT false NOT NULL;
