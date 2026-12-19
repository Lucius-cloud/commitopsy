CREATE TABLE "endpoint_deployment_sources" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"endpoint_id" bigint NOT NULL,
	"repository_id" text NOT NULL,
	"repository_full_name" text NOT NULL,
	"environment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "endpoint_deployment_sources_repository_id_check" CHECK (length(trim("endpoint_deployment_sources"."repository_id")) BETWEEN 1 AND 30),
	CONSTRAINT "endpoint_deployment_sources_repository_name_check" CHECK (length(trim("endpoint_deployment_sources"."repository_full_name")) BETWEEN 1 AND 255),
	CONSTRAINT "endpoint_deployment_sources_environment_check" CHECK (length(trim("endpoint_deployment_sources"."environment")) BETWEEN 1 AND 100),
	CONSTRAINT "endpoint_deployment_sources_retirement_check" CHECK ("endpoint_deployment_sources"."retired_at" IS NULL OR "endpoint_deployment_sources"."retired_at" >= "endpoint_deployment_sources"."created_at")
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"endpoint_id" bigint NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"first_failure_result_id" bigint NOT NULL,
	"confirming_failure_result_id" bigint NOT NULL,
	"first_recovery_result_id" bigint,
	"confirming_recovery_result_id" bigint,
	"started_at" timestamp with time zone NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"recovered_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incidents_status_check" CHECK ("incidents"."status" IN ('open', 'resolved')),
	CONSTRAINT "incidents_lifecycle_check" CHECK ((
        "incidents"."status" = 'open'
        AND "incidents"."first_recovery_result_id" IS NULL
        AND "incidents"."confirming_recovery_result_id" IS NULL
        AND "incidents"."recovered_at" IS NULL
        AND "incidents"."resolved_at" IS NULL
      ) OR (
        "incidents"."status" = 'resolved'
        AND "incidents"."first_recovery_result_id" IS NOT NULL
        AND "incidents"."confirming_recovery_result_id" IS NOT NULL
        AND "incidents"."recovered_at" IS NOT NULL
        AND "incidents"."resolved_at" IS NOT NULL
      )),
	CONSTRAINT "incidents_failure_evidence_distinct_check" CHECK ("incidents"."first_failure_result_id" <> "incidents"."confirming_failure_result_id"),
	CONSTRAINT "incidents_recovery_evidence_distinct_check" CHECK ("incidents"."first_recovery_result_id" IS NULL
        OR "incidents"."first_recovery_result_id" <> "incidents"."confirming_recovery_result_id"),
	CONSTRAINT "incidents_time_order_check" CHECK ("incidents"."started_at" <= "incidents"."detected_at"
        AND (
          "incidents"."status" = 'open'
          OR (
            "incidents"."detected_at" <= "incidents"."recovered_at"
            AND "incidents"."recovered_at" <= "incidents"."resolved_at"
          )
        ))
);
--> statement-breakpoint
ALTER TABLE "github_events" DROP CONSTRAINT "github_events_event_name_check";--> statement-breakpoint
ALTER TABLE "github_events" ADD COLUMN "source_event_id" text;--> statement-breakpoint
ALTER TABLE "github_events" ADD COLUMN "deployment_id" text;--> statement-breakpoint
ALTER TABLE "github_events" ADD COLUMN "deployment_environment" text;--> statement-breakpoint
ALTER TABLE "github_events" ADD COLUMN "deployment_state" text;--> statement-breakpoint
ALTER TABLE "endpoint_deployment_sources" ADD CONSTRAINT "endpoint_deployment_sources_endpoint_id_monitored_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."monitored_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_endpoint_id_monitored_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."monitored_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "health_check_results_endpoint_id_id_uq" ON "health_check_results" USING btree ("endpoint_id","id");--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_first_failure_same_endpoint_fk" FOREIGN KEY ("endpoint_id","first_failure_result_id") REFERENCES "public"."health_check_results"("endpoint_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_confirming_failure_same_endpoint_fk" FOREIGN KEY ("endpoint_id","confirming_failure_result_id") REFERENCES "public"."health_check_results"("endpoint_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_first_recovery_same_endpoint_fk" FOREIGN KEY ("endpoint_id","first_recovery_result_id") REFERENCES "public"."health_check_results"("endpoint_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_confirming_recovery_same_endpoint_fk" FOREIGN KEY ("endpoint_id","confirming_recovery_result_id") REFERENCES "public"."health_check_results"("endpoint_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "endpoint_deployment_sources_one_active_per_endpoint_uq" ON "endpoint_deployment_sources" USING btree ("endpoint_id") WHERE "endpoint_deployment_sources"."retired_at" IS NULL;--> statement-breakpoint
CREATE INDEX "endpoint_deployment_sources_repo_env_idx" ON "endpoint_deployment_sources" USING btree ("repository_id","environment");--> statement-breakpoint
CREATE INDEX "endpoint_deployment_sources_endpoint_history_idx" ON "endpoint_deployment_sources" USING btree ("endpoint_id","created_at","retired_at");--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_one_open_per_endpoint_uq" ON "incidents" USING btree ("endpoint_id") WHERE "incidents"."status" = 'open';--> statement-breakpoint
CREATE INDEX "incidents_endpoint_started_idx" ON "incidents" USING btree ("endpoint_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "github_events_source_identity_uq" ON "github_events" USING btree ("repository_id","event_name","source_event_id") WHERE "github_events"."source_event_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "github_events_deployment_correlation_idx" ON "github_events" USING btree ("repository_id","deployment_environment","deployment_state","occurred_at") WHERE "github_events"."event_name" = 'deployment_status';--> statement-breakpoint
ALTER TABLE "github_events" ADD CONSTRAINT "github_events_event_name_check" CHECK ("github_events"."event_name" IN (
        'push',
        'workflow_run',
        'deployment',
        'deployment_status'
      ));