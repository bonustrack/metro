ALTER TABLE "chat_members" ADD COLUMN IF NOT EXISTS "access" text NOT NULL DEFAULT 'write';
--> statement-breakpoint
ALTER TABLE "chat_members" ADD COLUMN IF NOT EXISTS "guest" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_access_check" CHECK ("access" IN ('read', 'write'));
--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "public" boolean NOT NULL DEFAULT false;

--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "org_access" text NOT NULL DEFAULT 'write';
--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_org_access_check" CHECK ("org_access" IN ('read', 'write'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_roles" (
	"chat" text NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
	"role" text NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
	"access" text NOT NULL DEFAULT 'write',
	"added_by" text NOT NULL,
	"added_at" bigint NOT NULL,
	CONSTRAINT "chat_roles_pkey" PRIMARY KEY ("chat", "role"),
	CONSTRAINT "chat_roles_access_check" CHECK ("access" IN ('read', 'write'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_roles_role_idx" ON "chat_roles" USING btree ("role");
