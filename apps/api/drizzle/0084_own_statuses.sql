ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "own_statuses" boolean DEFAULT false NOT NULL;
