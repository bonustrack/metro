CREATE SEQUENCE IF NOT EXISTS "memory_notes_seq";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memory_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"agent" text NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"path_hash" text NOT NULL,
	"path" text NOT NULL,
	"revision" integer NOT NULL,
	"size" integer NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"seq" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"updated_by" text,
	"updated_kind" text NOT NULL,
	CONSTRAINT "memory_notes_kind_check" CHECK ("updated_kind" IN ('agent', 'routine', 'person', 'import')),
	CONSTRAINT "memory_notes_by_check" CHECK (("updated_kind" = 'person') = ("updated_by" IS NOT NULL)),
	CONSTRAINT "memory_notes_deleted_check" CHECK (NOT "deleted" OR "size" = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_notes_path_idx" ON "memory_notes" USING btree ("agent", "path_hash");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "memory_notes_seq_idx" ON "memory_notes" USING btree ("agent", "seq");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memory_revisions" (
	"note" text NOT NULL REFERENCES "memory_notes"("id") ON DELETE CASCADE,
	"revision" integer NOT NULL,
	"content" text,
	"size" integer NOT NULL,
	"sha256" text,
	"deleted" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"kind" text NOT NULL,
	PRIMARY KEY ("note", "revision"),
	CONSTRAINT "memory_revisions_kind_check" CHECK ("kind" IN ('agent', 'routine', 'person', 'import')),
	CONSTRAINT "memory_revisions_by_check" CHECK (("kind" = 'person') = ("created_by" IS NOT NULL)),
	CONSTRAINT "memory_revisions_deleted_check" CHECK ("deleted" = ("content" IS NULL) AND "deleted" = ("sha256" IS NULL) AND (NOT "deleted" OR "size" = 0))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memory_imports" (
	"agent" text PRIMARY KEY NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"owner" text NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
	"answer" text NOT NULL,
	"imported" integer NOT NULL,
	"refused" integer NOT NULL,
	"created_at" bigint NOT NULL
);
