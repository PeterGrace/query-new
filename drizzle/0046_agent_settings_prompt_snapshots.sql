CREATE TABLE "app"."session_prompt_snapshots" (
	"session_id" uuid NOT NULL,
	"key" text NOT NULL,
	"system" text NOT NULL,
	"digests" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_prompt_snapshots_session_id_key_pk" PRIMARY KEY("session_id","key")
);
--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD COLUMN "agent_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."session_prompt_snapshots" ADD CONSTRAINT "session_prompt_snapshots_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;