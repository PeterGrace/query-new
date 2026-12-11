-- Labels on papers: the org-wide labels chats and dashboards carry, attached to
-- a paper. A new table older builds never read or write. Like session_labels
-- and dashboard_labels it has no org_id: both ends are org-scoped rows, and
-- every read joins through papers.org_id / labels.org_id.
--
-- Safe to re-run: IF NOT EXISTS, and the constraints are guarded.
CREATE TABLE IF NOT EXISTS "app"."paper_labels" (
	"paper_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paper_labels_paper_id_label_id_pk" PRIMARY KEY("paper_id","label_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_labels" ADD CONSTRAINT "paper_labels_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "app"."papers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_labels" ADD CONSTRAINT "paper_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "app"."labels"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "app"."paper_labels" ADD CONSTRAINT "paper_labels_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_paper_labels_label_id" ON "app"."paper_labels" USING btree ("label_id");
