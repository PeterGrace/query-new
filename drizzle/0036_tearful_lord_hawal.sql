ALTER TABLE "app"."mcp_connections" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."snowflake_connections" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."workflow_mcp_connections" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "app"."mcp_connections" CASCADE;--> statement-breakpoint
DROP TABLE "app"."snowflake_connections" CASCADE;--> statement-breakpoint
DROP TABLE "app"."workflow_mcp_connections" CASCADE;--> statement-breakpoint
ALTER TABLE "app"."dashboards" DROP COLUMN "connection_id";--> statement-breakpoint
ALTER TABLE "app"."decks" DROP COLUMN "connection_id";--> statement-breakpoint
ALTER TABLE "app"."scheduled_queries" DROP COLUMN "connection_id";--> statement-breakpoint
ALTER TABLE "app"."sessions" DROP COLUMN "connection_id";--> statement-breakpoint
ALTER TABLE "app"."workflows" DROP COLUMN "connection_id";
