ALTER TABLE "agents" DROP COLUMN IF EXISTS "instance_id", DROP COLUMN IF EXISTS "launch_region", DROP COLUMN IF EXISTS "launched_at", DROP COLUMN IF EXISTS "aws_connection";--> statement-breakpoint
DROP TABLE IF EXISTS "aws_connections";--> statement-breakpoint
DROP TABLE IF EXISTS "aws_external_ids";
