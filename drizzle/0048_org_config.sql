CREATE TABLE "app"."org_config_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"org_yaml" text DEFAULT '' NOT NULL,
	"semantic_yaml" text DEFAULT '' NOT NULL,
	"knowledge_md" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"note" text,
	CONSTRAINT "org_config_versions_version_key" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "app"."org_secrets" (
	"name" text PRIMARY KEY NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"iv" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"key_version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);
