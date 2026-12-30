ALTER TABLE "incidents" ADD COLUMN "opened_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "resolved_alert_at" timestamp with time zone;