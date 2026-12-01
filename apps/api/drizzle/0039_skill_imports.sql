CREATE TABLE IF NOT EXISTS "skill_imports" (
	"agent" text PRIMARY KEY NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
	"answer" text NOT NULL,
	"created_at" bigint NOT NULL
);
