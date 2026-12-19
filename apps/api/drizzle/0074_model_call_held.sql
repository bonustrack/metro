ALTER TABLE "model_calls" ADD COLUMN IF NOT EXISTS "held" text;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_held_check" CHECK (char_length("held") <= 2048) NOT VALID;
