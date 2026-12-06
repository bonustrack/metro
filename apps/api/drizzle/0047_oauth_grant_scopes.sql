ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "scopes" text[];
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_scopes_check" CHECK ("scopes" IS NULL OR (cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['connectors', 'memory']::text[]));
