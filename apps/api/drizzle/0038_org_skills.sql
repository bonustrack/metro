CREATE TABLE IF NOT EXISTS "skill_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"repository" text NOT NULL,
	"ref" text NOT NULL,
	"folder" text NOT NULL,
	"token" text NOT NULL,
	"repository_id" bigint,
	"commit" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"problem" text,
	"synced_at" bigint,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"next_at" bigint DEFAULT 0 NOT NULL,
	"claimed_until" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "skill_sources_status_check" CHECK ("status" IN ('pending', 'ok', 'error'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_sources_owner_idx" ON "skill_sources" USING btree ("owner");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_sources_next_idx" ON "skill_sources" USING btree ("next_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "skills" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"origin" text NOT NULL,
	"source" text REFERENCES "skill_sources"("id") ON DELETE CASCADE,
	"revision" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "skills_origin_check" CHECK ("origin" IN ('page', 'github', 'import')),
	CONSTRAINT "skills_source_check" CHECK (("origin" = 'github') = ("source" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "skills_owner_name_idx" ON "skills" USING btree ("owner", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skills_source_idx" ON "skills" USING btree ("source");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "skill_revisions" (
	"skill" text NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
	"revision" integer NOT NULL,
	"size" bigint NOT NULL,
	"created_by" text,
	"created_at" bigint NOT NULL,
	PRIMARY KEY ("skill", "revision")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "skill_files" (
	"skill" text NOT NULL,
	"revision" integer NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"executable" boolean DEFAULT false NOT NULL,
	PRIMARY KEY ("skill", "revision", "path"),
	FOREIGN KEY ("skill", "revision") REFERENCES "skill_revisions"("skill", "revision") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_files_sha256_idx" ON "skill_files" USING btree ("sha256");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "skill_blobs" (
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"sha256" text NOT NULL,
	"body" text NOT NULL,
	"size" integer NOT NULL,
	"created_at" bigint NOT NULL,
	PRIMARY KEY ("owner", "sha256")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_blobs_created_idx" ON "skill_blobs" USING btree ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "skill_agents" (
	"skill" text NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"created_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	PRIMARY KEY ("skill", "agent")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_agents_agent_idx" ON "skill_agents" USING btree ("agent");
