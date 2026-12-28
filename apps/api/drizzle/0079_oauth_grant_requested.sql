ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "requested" text[];
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_requested_check" CHECK ("requested" IS NULL OR "requested" = ARRAY['gateway']::text[]);
--> statement-breakpoint
ALTER TABLE "oauth_grants" DROP CONSTRAINT IF EXISTS "oauth_grants_scopes_check";
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_scopes_check" CHECK (CASE WHEN "requested" IS NULL THEN "scopes" IS NULL OR (cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['connectors', 'memory']::text[]) ELSE ("code_hash" IS NULL AND "scopes" IS NULL) OR ("scopes" IS NOT NULL AND cardinality("scopes") >= 1 AND "scopes" <@ "requested") END);
