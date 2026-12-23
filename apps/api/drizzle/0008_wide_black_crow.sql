ALTER TABLE "endpoint_deployment_sources" ADD COLUMN "production_workflow_id" text;--> statement-breakpoint
ALTER TABLE "endpoint_deployment_sources" ADD COLUMN "production_workflow_path" text;--> statement-breakpoint
ALTER TABLE "endpoint_deployment_sources" ADD CONSTRAINT "endpoint_deployment_sources_workflow_selection_check" CHECK ((
    (
      "endpoint_deployment_sources"."production_workflow_id" IS NULL
      AND "endpoint_deployment_sources"."production_workflow_path" IS NULL
    )
    OR (
      "endpoint_deployment_sources"."production_workflow_id" IS NOT NULL
      AND "endpoint_deployment_sources"."production_workflow_path" IS NOT NULL
      AND "endpoint_deployment_sources"."production_workflow_id" ~ '^[1-9][0-9]{0,29}$'
      AND length(trim("endpoint_deployment_sources"."production_workflow_path")) BETWEEN 1 AND 500
    )
    ));