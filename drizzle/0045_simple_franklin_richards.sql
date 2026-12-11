CREATE TABLE "app"."inference_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"source" text NOT NULL,
	"model" text NOT NULL,
	"status_code" integer,
	"error_type" text,
	"message" text NOT NULL,
	"request_id" text,
	"attempt" integer,
	"final" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."inference_errors" ADD CONSTRAINT "inference_errors_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_inference_errors_created" ON "app"."inference_errors" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_inference_errors_run" ON "app"."inference_errors" USING btree ("run_id");