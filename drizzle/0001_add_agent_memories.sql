CREATE TABLE IF NOT EXISTS "app"."agent_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "agent_memories_user_path_key" UNIQUE("user_id","path")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_agent_memories_user_id" ON "app"."agent_memories" USING btree ("user_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app"."agent_memories" ADD CONSTRAINT "agent_memories_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
