ALTER TABLE "app"."mcp_audit_log" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "app"."mcp_audit_log" ADD COLUMN "user_agent" text;--> statement-breakpoint
CREATE INDEX "idx_mcp_audit_ip_created" ON "app"."mcp_audit_log" USING btree ("ip","created_at" DESC NULLS LAST);