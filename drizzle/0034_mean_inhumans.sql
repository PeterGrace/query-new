ALTER TABLE "app"."mcp_audit_log" DROP CONSTRAINT "mcp_audit_log_user_id_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."mcp_audit_log" ADD CONSTRAINT "mcp_audit_log_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;