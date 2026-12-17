CREATE TABLE IF NOT EXISTS "routines" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"created_by" text NOT NULL,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"rule" text NOT NULL,
	"enabled" boolean NOT NULL DEFAULT true,
	"paused" text,
	"next_at" bigint,
	"last_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "routines_paused_check" CHECK ("paused" IS NULL OR "paused" IN ('maker_left', 'no_server'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "routines_owner_idx" ON "routines" USING btree ("owner", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "routines_due_idx" ON "routines" USING btree ("next_at") WHERE "enabled";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "routines_agent_idx" ON "routines" USING btree ("agent");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "routine_runs" (
	"chat" text PRIMARY KEY NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
	"routine" text NOT NULL REFERENCES "routines"("id") ON DELETE CASCADE,
	"at" bigint NOT NULL,
	"state" text NOT NULL,
	"error" text,
	CONSTRAINT "routine_runs_state_check" CHECK ("state" IN ('starting', 'running', 'done', 'error', 'stopped', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "routine_runs_routine_idx" ON "routine_runs" USING btree ("routine", "at" DESC);
