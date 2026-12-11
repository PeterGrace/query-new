CREATE TABLE "app"."custom_fonts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family" text NOT NULL,
	"style" text DEFAULT 'normal' NOT NULL,
	"weight" text DEFAULT '400' NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_fonts_style_check" CHECK ("app"."custom_fonts"."style" IN ('normal','italic')),
	CONSTRAINT "custom_fonts_media_type_check" CHECK ("app"."custom_fonts"."media_type" IN ('font/ttf','font/otf','font/woff','font/woff2'))
);
--> statement-breakpoint
ALTER TABLE "app"."custom_fonts" ADD CONSTRAINT "custom_fonts_uploaded_by_profiles_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_custom_fonts_family" ON "app"."custom_fonts" USING btree ("family");