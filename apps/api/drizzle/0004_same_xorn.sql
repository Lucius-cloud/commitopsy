CREATE TABLE "github_app_connection_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_hash" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"stage" text DEFAULT 'installation' NOT NULL,
	"installation_id" text,
	"code_verifier" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_app_connection_states_state_hash_check" CHECK ("github_app_connection_states"."state_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "github_app_connection_states_stage_check" CHECK ("github_app_connection_states"."stage" IN ('installation', 'oauth', 'processing')),
	CONSTRAINT "github_app_connection_states_transition_check" CHECK ((
        "github_app_connection_states"."stage" = 'installation'
        AND "github_app_connection_states"."installation_id" IS NULL
        AND "github_app_connection_states"."code_verifier" IS NULL
      ) OR (
        "github_app_connection_states"."stage" IN ('oauth', 'processing')
        AND "github_app_connection_states"."installation_id" IS NOT NULL
        AND "github_app_connection_states"."code_verifier" IS NOT NULL
      )),
	CONSTRAINT "github_app_connection_states_installation_id_check" CHECK ("github_app_connection_states"."installation_id" IS NULL
        OR "github_app_connection_states"."installation_id" ~ '^[1-9][0-9]{0,29}$'),
	CONSTRAINT "github_app_connection_states_pkce_verifier_check" CHECK ("github_app_connection_states"."code_verifier" IS NULL
        OR length("github_app_connection_states"."code_verifier") BETWEEN 43 AND 128),
	CONSTRAINT "github_app_connection_states_expiry_check" CHECK ("github_app_connection_states"."expires_at" > "github_app_connection_states"."created_at")
);
--> statement-breakpoint
CREATE TABLE "github_app_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"installation_id" text NOT NULL,
	"account_id" text NOT NULL,
	"account_login" text NOT NULL,
	"account_type" text NOT NULL,
	"repository_selection" text NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"linked_by_user_id" text,
	"suspended_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"github_created_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_app_installations_installation_id_check" CHECK ("github_app_installations"."installation_id" ~ '^[1-9][0-9]{0,29}$'),
	CONSTRAINT "github_app_installations_account_id_check" CHECK ("github_app_installations"."account_id" ~ '^[1-9][0-9]{0,29}$'),
	CONSTRAINT "github_app_installations_account_login_check" CHECK (length(trim("github_app_installations"."account_login")) BETWEEN 1 AND 255),
	CONSTRAINT "github_app_installations_account_type_check" CHECK ("github_app_installations"."account_type" IN ('User', 'Organization')),
	CONSTRAINT "github_app_installations_repository_selection_check" CHECK ("github_app_installations"."repository_selection" IN ('all', 'selected')),
	CONSTRAINT "github_app_installations_status_check" CHECK ("github_app_installations"."status" IN ('active', 'suspended', 'removed')),
	CONSTRAINT "github_app_installations_lifecycle_check" CHECK ((
        "github_app_installations"."status" = 'active'
        AND "github_app_installations"."suspended_at" IS NULL
        AND "github_app_installations"."removed_at" IS NULL
      ) OR (
        "github_app_installations"."status" = 'suspended'
        AND "github_app_installations"."suspended_at" IS NOT NULL
        AND "github_app_installations"."removed_at" IS NULL
      ) OR (
        "github_app_installations"."status" = 'removed'
        AND "github_app_installations"."removed_at" IS NOT NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "github_app_connection_states" ADD CONSTRAINT "github_app_connection_states_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_app_connection_states" ADD CONSTRAINT "github_app_connection_states_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD CONSTRAINT "github_app_installations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_app_installations" ADD CONSTRAINT "github_app_installations_linked_by_user_id_user_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_app_connection_states_state_hash_uq" ON "github_app_connection_states" USING btree ("state_hash");--> statement-breakpoint
CREATE INDEX "github_app_connection_states_expiry_idx" ON "github_app_connection_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "github_app_connection_states_user_workspace_idx" ON "github_app_connection_states" USING btree ("user_id","workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "github_app_installations_installation_id_uq" ON "github_app_installations" USING btree ("installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "github_app_installations_active_account_uq" ON "github_app_installations" USING btree ("account_id") WHERE "github_app_installations"."status" IN ('active', 'suspended');--> statement-breakpoint
CREATE INDEX "github_app_installations_workspace_status_idx" ON "github_app_installations" USING btree ("workspace_id","status");