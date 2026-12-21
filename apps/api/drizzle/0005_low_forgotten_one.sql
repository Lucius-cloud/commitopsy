CREATE TABLE "github_app_repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"installation_record_id" uuid NOT NULL,
	"repository_id" text NOT NULL,
	"name" text NOT NULL,
	"full_name" text NOT NULL,
	"owner_id" text NOT NULL,
	"owner_login" text NOT NULL,
	"visibility" text NOT NULL,
	"is_private" boolean NOT NULL,
	"html_url" text NOT NULL,
	"default_branch" text,
	"archived" boolean DEFAULT false NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"github_created_at" timestamp with time zone NOT NULL,
	"github_updated_at" timestamp with time zone NOT NULL,
	"last_seen_sync_generation" integer NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_app_repositories_repository_id_check" CHECK ("github_app_repositories"."repository_id" ~ '^[1-9][0-9]{0,29}$'),
	CONSTRAINT "github_app_repositories_owner_id_check" CHECK ("github_app_repositories"."owner_id" ~ '^[1-9][0-9]{0,29}$'),
	CONSTRAINT "github_app_repositories_name_check" CHECK (length(trim("github_app_repositories"."name")) BETWEEN 1 AND 100),
	CONSTRAINT "github_app_repositories_full_name_check" CHECK (length(trim("github_app_repositories"."full_name")) BETWEEN 1 AND 255),
	CONSTRAINT "github_app_repositories_owner_login_check" CHECK (length(trim("github_app_repositories"."owner_login")) BETWEEN 1 AND 255),
	CONSTRAINT "github_app_repositories_visibility_check" CHECK ("github_app_repositories"."visibility" IN ('public', 'private', 'internal')),
	CONSTRAINT "github_app_repositories_html_url_check" CHECK ("github_app_repositories"."html_url" ~ '^https://github[.]com/'),
	CONSTRAINT "github_app_repositories_default_branch_check" CHECK ("github_app_repositories"."default_branch" IS NULL
        OR length("github_app_repositories"."default_branch") <= 255),
	CONSTRAINT "github_app_repositories_generation_check" CHECK ("github_app_repositories"."last_seen_sync_generation" > 0)
);
--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD COLUMN "repository_sync_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD COLUMN "repositories_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_app_repositories" ADD CONSTRAINT "github_app_repositories_installation_record_id_github_app_installations_id_fk" FOREIGN KEY ("installation_record_id") REFERENCES "public"."github_app_installations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_app_repositories_installation_repository_uq" ON "github_app_repositories" USING btree ("installation_record_id","repository_id");--> statement-breakpoint
CREATE INDEX "github_app_repositories_active_lookup_idx" ON "github_app_repositories" USING btree ("installation_record_id","full_name") WHERE "github_app_repositories"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "github_app_repositories_generation_idx" ON "github_app_repositories" USING btree ("installation_record_id","last_seen_sync_generation");--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD CONSTRAINT "github_app_installations_repository_sync_generation_check" CHECK ("github_app_installations"."repository_sync_generation" >= 0);--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD CONSTRAINT "github_app_installations_repositories_synced_at_check" CHECK ("github_app_installations"."repositories_synced_at" IS NULL
        OR "github_app_installations"."repository_sync_generation" > 0);