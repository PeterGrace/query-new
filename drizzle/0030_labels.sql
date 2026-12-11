CREATE TABLE "app"."dashboard_labels" (
	"dashboard_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_labels_dashboard_id_label_id_pk" PRIMARY KEY("dashboard_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "app"."labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"color" text DEFAULT 'slate' NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."session_labels" (
	"session_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_labels_session_id_label_id_pk" PRIMARY KEY("session_id","label_id")
);
--> statement-breakpoint
ALTER TABLE "app"."dashboard_labels" ADD CONSTRAINT "dashboard_labels_dashboard_id_dashboards_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "app"."dashboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dashboard_labels" ADD CONSTRAINT "dashboard_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "app"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."dashboard_labels" ADD CONSTRAINT "dashboard_labels_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."labels" ADD CONSTRAINT "labels_owner_user_id_profiles_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_labels" ADD CONSTRAINT "session_labels_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_labels" ADD CONSTRAINT "session_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "app"."labels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_labels" ADD CONSTRAINT "session_labels_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_dashboard_labels_label_id" ON "app"."dashboard_labels" USING btree ("label_id");--> statement-breakpoint
CREATE UNIQUE INDEX "labels_name_lower_key" ON "app"."labels" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "idx_labels_owner_user_id" ON "app"."labels" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "idx_session_labels_label_id" ON "app"."session_labels" USING btree ("label_id");