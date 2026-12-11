CREATE TABLE "app"."deck_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"media_type" text NOT NULL,
	"data" text NOT NULL,
	"caption" text,
	"alt_text" text,
	"source_note" text,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "deck_assets_media_type_check" CHECK ("app"."deck_assets"."media_type" IN ('image/png','image/jpeg','image/webp'))
);
--> statement-breakpoint
CREATE TABLE "app"."deck_shares" (
	"deck_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deck_shares_deck_id_user_id_pk" PRIMARY KEY("deck_id","user_id"),
	CONSTRAINT "deck_shares_role_check" CHECK ("app"."deck_shares"."role" IN ('viewer','editor'))
);
--> statement-breakpoint
CREATE TABLE "app"."deck_slides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"type" text NOT NULL,
	"config" jsonb NOT NULL,
	"kicker" text,
	"speaker_notes" text DEFAULT '' NOT NULL,
	"source_label" text,
	"query" text,
	"asset_id" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "app"."deck_themes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"theme" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "deck_themes_user_name_key" UNIQUE("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "app"."deck_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"snapshot" jsonb NOT NULL,
	"author_kind" text NOT NULL,
	"author_user_id" uuid,
	"run_id" uuid,
	"trigger_message_id" uuid,
	"change_summary" text,
	"restored_from_version_id" uuid,
	"thumbnail" text,
	CONSTRAINT "deck_versions_deck_version_key" UNIQUE("deck_id","version_number")
);
--> statement-breakpoint
CREATE TABLE "app"."decks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"connection_id" uuid,
	"title" text NOT NULL,
	"subtitle" text,
	"source_session_id" uuid,
	"source_snapshot" jsonb,
	"visibility" text DEFAULT 'private' NOT NULL,
	"approved_outline" jsonb,
	"theme" jsonb,
	"thumbnail" text,
	"active_version_id" uuid,
	"certified_by" uuid,
	"certified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "decks_visibility_check" CHECK ("app"."decks"."visibility" IN ('private','org'))
);
--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN "deck_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."runs" ADD COLUMN "slide_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."deck_assets" ADD CONSTRAINT "deck_assets_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "app"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_shares" ADD CONSTRAINT "deck_shares_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "app"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_shares" ADD CONSTRAINT "deck_shares_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_slides" ADD CONSTRAINT "deck_slides_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "app"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_slides" ADD CONSTRAINT "deck_slides_asset_id_deck_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "app"."deck_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_themes" ADD CONSTRAINT "deck_themes_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_versions" ADD CONSTRAINT "deck_versions_deck_id_decks_id_fk" FOREIGN KEY ("deck_id") REFERENCES "app"."decks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_versions" ADD CONSTRAINT "deck_versions_author_user_id_profiles_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."deck_versions" ADD CONSTRAINT "deck_versions_trigger_message_id_messages_id_fk" FOREIGN KEY ("trigger_message_id") REFERENCES "app"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."decks" ADD CONSTRAINT "decks_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."decks" ADD CONSTRAINT "decks_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."decks" ADD CONSTRAINT "decks_connection_id_snowflake_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "app"."snowflake_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."decks" ADD CONSTRAINT "decks_certified_by_profiles_id_fk" FOREIGN KEY ("certified_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_deck_assets_deck_id" ON "app"."deck_assets" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "idx_deck_shares_user_id" ON "app"."deck_shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_deck_slides_deck_id" ON "app"."deck_slides" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "idx_deck_versions_deck_created" ON "app"."deck_versions" USING btree ("deck_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_decks_user_id" ON "app"."decks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_decks_session_id" ON "app"."decks" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_decks_visibility_updated_at" ON "app"."decks" USING btree ("visibility","updated_at" DESC NULLS LAST);