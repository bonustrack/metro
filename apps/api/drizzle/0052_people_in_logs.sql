ALTER TABLE "mcp_approvals" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "mcp_approvals" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "mcp_approvals" ADD CONSTRAINT "mcp_approvals_asker_check" CHECK (num_nonnulls("agent", "user_id") = 1);
--> statement-breakpoint
DROP INDEX IF EXISTS "mcp_approvals_pending_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_approvals_pending_idx" ON "mcp_approvals" USING btree (coalesce("agent", ''), coalesce("user_id", ''), "connector", "tool", "args_digest", coalesce("token", '')) WHERE "state" = 'pending';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_approvals_user_idx" ON "mcp_approvals" USING btree ("user_id") WHERE "user_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "mcp_calls" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "mcp_calls" ADD CONSTRAINT "mcp_calls_caller_check" CHECK (num_nonnulls("agent", "user_id") = 1) NOT VALID;
--> statement-breakpoint
ALTER TABLE "model_calls" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_caller_check" CHECK (num_nonnulls("agent", "user_id") = 1) NOT VALID;
--> statement-breakpoint
ALTER TABLE "skill_uses" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "skill_uses" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "skill_uses" ADD CONSTRAINT "skill_uses_caller_check" CHECK (num_nonnulls("agent", "user_id") = 1) NOT VALID;
--> statement-breakpoint
ALTER TABLE "push_outbox" ALTER COLUMN "agent" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "push_outbox" ADD COLUMN IF NOT EXISTS "user_id" text;
--> statement-breakpoint
ALTER TABLE "push_outbox" ADD CONSTRAINT "push_outbox_asker_check" CHECK (num_nonnulls("agent", "user_id") >= 1);
--> statement-breakpoint
DROP INDEX IF EXISTS "push_outbox_approval_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "push_outbox_approval_idx" ON "push_outbox" USING btree (coalesce("agent", ''), coalesce("user_id", ''), "approval");
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "membership" text REFERENCES "memberships"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "oauth_grants" DROP CONSTRAINT IF EXISTS "oauth_grants_approved_check";
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_approved_check" CHECK (num_nonnulls("agent", "membership") <= 1 AND ("code_hash" IS NULL) = (num_nonnulls("agent", "membership") = 0) AND ("code_hash" IS NULL) = ("owner" IS NULL) AND ("owner" IS NULL) = ("created_by" IS NULL));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "member_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"membership" text NOT NULL REFERENCES "memberships"("id") ON DELETE CASCADE,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" text[] DEFAULT '{connectors}' NOT NULL,
	"created_at" bigint NOT NULL,
	"last_used_at" bigint,
	"revoked_at" bigint,
	CONSTRAINT "member_tokens_label_check" CHECK (char_length("label") BETWEEN 1 AND 64),
	CONSTRAINT "member_tokens_scopes_check" CHECK (cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['connectors', 'gateway', 'memory']::text[])
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "member_tokens_token_hash_idx" ON "member_tokens" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "member_tokens_membership_idx" ON "member_tokens" USING btree ("membership", "created_at");
