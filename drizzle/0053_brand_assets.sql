-- Logo and favicon uploads (Settings > Admin > Branding). Append-only: the
-- newest row of a kind is served, older rows are history.
CREATE TABLE IF NOT EXISTS "app"."brand_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"content" "bytea" NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_assets_kind_check" CHECK ("app"."brand_assets"."kind" IN ('logo','favicon')),
	CONSTRAINT "brand_assets_content_type_check" CHECK ("app"."brand_assets"."content_type" IN ('image/png','image/webp','image/x-icon'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_brand_assets_kind_created" ON "app"."brand_assets" USING btree ("kind","created_at");