
import {
  bigserial,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";

import { sql } from "drizzle-orm";
import { user } from "./auth-schema.js";

// -----------------------------------------------------------------------------
// Shared domain types
// -----------------------------------------------------------------------------

export type SupportedGithubEventName =
  | "push"
  | "workflow_run"
  | "deployment"
  | "deployment_status";

export type GithubAppInstallationStatus =
  | "active"
  | "suspended"
  | "removed";

export type GithubAppConnectionStage =
  | "installation"
  | "oauth"
  | "processing";

export type GithubEventSummary = Record<string, unknown>;

export type HealthCheckOutcome = "healthy" | "unhealthy";

export type WorkspaceRole = "owner" | "admin" | "member";

export type IncidentStatus = "open" | "resolved";

// -----------------------------------------------------------------------------
// GitHub events
// -----------------------------------------------------------------------------

/**
 * Immutable record of a normalized GitHub webhook delivery.
 *
 * deliveryId:
 *   Identifies the GitHub webhook delivery.
 *
 * sourceEventId:
 *   Identifies the underlying GitHub resource:
 *   - deployment: deployment ID
 *   - deployment_status: individual deployment status ID
 *
 * installationRecordId:
 *   Internal identity of the verified GitHub App installation
 *   that authorized the event.
 *
 * These identities must not be conflated.
 */
export const githubEvents = pgTable(
  "github_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    deliveryId: text("delivery_id").notNull(),

    eventName: text("event_name")
      .$type<SupportedGithubEventName>()
      .notNull(),

    action: text("action"),

    repositoryId: text("repository_id").notNull(),

    repositoryFullName: text("repository_full_name").notNull(),

    // Verified internal GitHub App installation provenance.
    //
    // Nullable for historical events and legacy generic webhook events.
    // New GitHub App events must populate this through the authorized
    // event-persistence path.
    //
    // The referenced installation record is retained historically.
    installationRecordId: uuid("installation_record_id").references(
      () => githubAppInstallations.id,
      {
        onDelete: "restrict"
      }
    ),

    occurredAt: timestamp("occurred_at", {
      withTimezone: true,
      mode: "date"
    }),

    receivedAt: timestamp("received_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    commitSha: text("commit_sha"),

    // Stable identity of the underlying GitHub resource.
    sourceEventId: text("source_event_id"),

    // GitHub deployment ID shared by deployment and deployment_status events.
    deploymentId: text("deployment_id"),

    // Deployment environment, for example production or staging.
    deploymentEnvironment: text("deployment_environment"),

    // Populated for deployment_status events.
    deploymentState: text("deployment_state"),

    summary: jsonb("summary")
      .$type<GithubEventSummary>()
      .notNull()
  },
  (table) => [
    // A webhook delivery may only be persisted once.
    uniqueIndex("github_events_delivery_id_uq").on(
      table.deliveryId
    ),

    // Prevent duplicate persistence of the same underlying GitHub resource.
    // NULL sourceEventId values are intentionally excluded.
    uniqueIndex("github_events_source_identity_uq")
      .on(
        table.repositoryId,
        table.eventName,
        table.sourceEventId
      )
      .where(sql`${table.sourceEventId} IS NOT NULL`),

    index("github_events_repository_received_idx").on(
      table.repositoryFullName,
      table.receivedAt
    ),

    index("github_events_repository_occurred_idx").on(
      table.repositoryFullName,
      table.occurredAt
    ),

    // Supports installation-scoped event history and provenance queries.
    index("github_events_installation_received_idx").on(
      table.installationRecordId,
      table.receivedAt
    ),

    // Supports deployment evidence lookup by repository, environment,
    // state, and event occurrence time.
    index("github_events_deployment_correlation_idx")
      .on(
        table.repositoryId,
        table.deploymentEnvironment,
        table.deploymentState,
        table.occurredAt
      )
      .where(sql`${table.eventName} = 'deployment_status'`),

    // The next three support workflow evidence lookup. Their expressions
    // must match the filters in workflow-evidence-repository.ts.

    // Finds runs of a configured workflow by event occurrence time.
    index("github_events_workflow_run_lookup_idx")
      .on(
        table.repositoryId,
        sql`(${table.summary} ->> 'workflowId')`,
        table.occurredAt
      )
      .where(sql`${table.eventName} = 'workflow_run'`),

    // Finds deployments that name the workflow run that created them.
    index("github_events_deployment_run_link_idx")
      .on(
        table.repositoryId,
        sql`(${table.summary} ->> 'workflowRunId')`
      )
      .where(
        sql`${table.eventName} IN ('deployment', 'deployment_status')`
      ),

    // Finds pushes and deployments of an exact commit.
    index("github_events_commit_lookup_idx")
      .on(table.repositoryId, table.commitSha)
      .where(
        sql`${table.eventName} IN ('push', 'deployment', 'deployment_status')`
      ),

    check(
      "github_events_event_name_check",
      sql`${table.eventName} IN (
        'push',
        'workflow_run',
        'deployment',
        'deployment_status'
      )`
    )
  ]
);

// -----------------------------------------------------------------------------
// Workspaces
// -----------------------------------------------------------------------------

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    name: text("name").notNull(),

    // Non-null for personal workspaces.
    // Unique index allows only one personal workspace per user.
    personalOwnerUserId: text("personal_owner_user_id").references(
      () => user.id,
      { onDelete: "cascade" }
    ),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("workspaces_personal_owner_user_id_uq").on(
      table.personalOwnerUserId
    ),

    check(
      "workspaces_name_check",
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    )
  ]
);

// -----------------------------------------------------------------------------
// Workspace memberships
// -----------------------------------------------------------------------------

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, {
        onDelete: "cascade"
      }),

    userId: text("user_id")
      .notNull()
      .references(() => user.id, {
        onDelete: "cascade"
      }),

    role: text("role")
      .$type<WorkspaceRole>()
      .notNull()
      .default("member"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("workspace_members_workspace_user_uq").on(
      table.workspaceId,
      table.userId
    ),

    index("workspace_members_user_idx").on(table.userId),

    check(
      "workspace_members_role_check",
      sql`${table.role} IN ('owner', 'admin', 'member')`
    )
  ]
);

// -----------------------------------------------------------------------------
// GitHub App installations
// -----------------------------------------------------------------------------

/**
 * A verified GitHub App installation belongs to exactly one workspace.
 *
 * installationId is GitHub's stable installation identifier, stored as
 * text to avoid JavaScript integer precision problems.
 *
 * Removed installations remain persisted for historical integrity.
 *
 * repositorySyncGeneration:
 *   Highest repository synchronization attempt generation issued.
 *   A generation is incremented before a remote synchronization begins.
 *   Completion must verify that its generation is still current before
 *   applying repository changes.
 *
 * repositoriesSyncedAt:
 *   Timestamp of the most recent successfully completed synchronization.
 *   A failed synchronization must never update this timestamp.
 */
export const githubAppInstallations = pgTable(
  "github_app_installations",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, {
        onDelete: "restrict"
      }),

    installationId: text("installation_id").notNull(),

    // Stable GitHub account ID; login is display metadata only.
    accountId: text("account_id").notNull(),

    accountLogin: text("account_login").notNull(),

    accountType: text("account_type").notNull(),

    repositorySelection: text("repository_selection").notNull(),

    permissions: jsonb("permissions")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),

    events: jsonb("events")
      .$type<string[]>()
      .notNull()
      .default([]),

    status: text("status")
      .$type<GithubAppInstallationStatus>()
      .notNull()
      .default("active"),

    linkedByUserId: text("linked_by_user_id").references(
      () => user.id,
      { onDelete: "set null" }
    ),

    suspendedAt: timestamp("suspended_at", {
      withTimezone: true,
      mode: "date"
    }),

    removedAt: timestamp("removed_at", {
      withTimezone: true,
      mode: "date"
    }),

    githubCreatedAt: timestamp("github_created_at", {
      withTimezone: true,
      mode: "date"
    }),

    // Highest synchronization attempt generation issued for this installation.
    repositorySyncGeneration: integer(
      "repository_sync_generation"
    )
      .notNull()
      .default(0),

    // Last successfully completed repository synchronization.
    repositoriesSyncedAt: timestamp(
      "repositories_synced_at",
      {
        withTimezone: true,
        mode: "date"
      }
    ),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    // One GitHub installation cannot belong to multiple workspaces.
    uniqueIndex("github_app_installations_installation_id_uq")
      .on(table.installationId),

    // Prevent the same active or suspended GitHub account installation
    // from being claimed by another workspace.
    uniqueIndex("github_app_installations_active_account_uq")
      .on(table.accountId)
      .where(sql`${table.status} IN ('active', 'suspended')`),

    index("github_app_installations_workspace_status_idx").on(
      table.workspaceId,
      table.status
    ),

    check(
      "github_app_installations_installation_id_check",
      sql`${table.installationId} ~ '^[1-9][0-9]{0,29}$'`
    ),

    check(
      "github_app_installations_account_id_check",
      sql`${table.accountId} ~ '^[1-9][0-9]{0,29}$'`
    ),

    check(
      "github_app_installations_account_login_check",
      sql`length(trim(${table.accountLogin})) BETWEEN 1 AND 255`
    ),

    check(
      "github_app_installations_account_type_check",
      sql`${table.accountType} IN ('User', 'Organization')`
    ),

    check(
      "github_app_installations_repository_selection_check",
      sql`${table.repositorySelection} IN ('all', 'selected')`
    ),

    check(
      "github_app_installations_status_check",
      sql`${table.status} IN ('active', 'suspended', 'removed')`
    ),

    check(
      "github_app_installations_lifecycle_check",
      sql`(
        ${table.status} = 'active'
        AND ${table.suspendedAt} IS NULL
        AND ${table.removedAt} IS NULL
      ) OR (
        ${table.status} = 'suspended'
        AND ${table.suspendedAt} IS NOT NULL
        AND ${table.removedAt} IS NULL
      ) OR (
        ${table.status} = 'removed'
        AND ${table.removedAt} IS NOT NULL
      )`
    ),

    check(
      "github_app_installations_repository_sync_generation_check",
      sql`${table.repositorySyncGeneration} >= 0`
    ),

    check(
      "github_app_installations_repositories_synced_at_check",
      sql`${table.repositoriesSyncedAt} IS NULL
        OR ${table.repositorySyncGeneration} > 0`
    )
  ]
);

// -----------------------------------------------------------------------------
// GitHub App repositories
// -----------------------------------------------------------------------------

/**
 * Repository catalogue synchronized from a verified GitHub App installation.
 *
 * Repository identity:
 *   (installationRecordId, repositoryId)
 *
 * Repository IDs are GitHub's stable numeric identifiers stored as text.
 * Names, full names and owner logins are mutable display metadata.
 *
 * lastSeenSyncGeneration:
 *   The most recent successfully applied synchronization generation
 *   in which this repository was present.
 *
 * removedAt:
 *   NULL means currently accessible through this installation.
 *   A timestamp means the repository was absent from a later complete
 *   synchronization snapshot.
 *
 * Repository records are retained after removal.
 * Historical GitHub event evidence and endpoint mappings are not deleted.
 */
export const githubAppRepositories = pgTable(
  "github_app_repositories",
  {
    id: uuid("id")
      .defaultRandom()
      .primaryKey(),

    // Internal UUID of the verified GitHub App installation record.
    installationRecordId: uuid("installation_record_id")
      .notNull()
      .references(
        () => githubAppInstallations.id,
        {
          onDelete: "restrict"
        }
      ),

    // Stable GitHub repository ID.
    repositoryId: text("repository_id").notNull(),

    name: text("name").notNull(),

    fullName: text("full_name").notNull(),

    // Stable GitHub owner ID.
    ownerId: text("owner_id").notNull(),

    // Mutable owner login, retained for display.
    ownerLogin: text("owner_login").notNull(),

    visibility: text("visibility")
      .$type<"public" | "private" | "internal">()
      .notNull(),

    isPrivate: boolean("is_private").notNull(),

    htmlUrl: text("html_url").notNull(),

    defaultBranch: text("default_branch"),

    archived: boolean("archived")
      .notNull()
      .default(false),

    disabled: boolean("disabled")
      .notNull()
      .default(false),

    githubCreatedAt: timestamp("github_created_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),

    githubUpdatedAt: timestamp("github_updated_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),

    // Generation of the most recent successfully applied sync
    // containing this repository.
    lastSeenSyncGeneration: integer(
      "last_seen_sync_generation"
    ).notNull(),

    // NULL means currently accessible through this installation.
    removedAt: timestamp("removed_at", {
      withTimezone: true,
      mode: "date"
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    // A repository may only appear once per installation.
    uniqueIndex(
      "github_app_repositories_installation_repository_uq"
    ).on(
      table.installationRecordId,
      table.repositoryId
    ),

    // Efficient lookup of currently accessible repositories.
    index(
      "github_app_repositories_active_lookup_idx"
    )
      .on(
        table.installationRecordId,
        table.fullName
      )
      .where(sql`${table.removedAt} IS NULL`),

    // Supports generation-based removal reconciliation.
    index(
      "github_app_repositories_generation_idx"
    ).on(
      table.installationRecordId,
      table.lastSeenSyncGeneration
    ),

    check(
      "github_app_repositories_repository_id_check",
      sql`${table.repositoryId} ~ '^[1-9][0-9]{0,29}$'`
    ),

    check(
      "github_app_repositories_owner_id_check",
      sql`${table.ownerId} ~ '^[1-9][0-9]{0,29}$'`
    ),

    check(
      "github_app_repositories_name_check",
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),

    check(
      "github_app_repositories_full_name_check",
      sql`length(trim(${table.fullName})) BETWEEN 1 AND 255`
    ),

    check(
      "github_app_repositories_owner_login_check",
      sql`length(trim(${table.ownerLogin})) BETWEEN 1 AND 255`
    ),

    check(
      "github_app_repositories_visibility_check",
      sql`${table.visibility} IN ('public', 'private', 'internal')`
    ),

    check(
      "github_app_repositories_html_url_check",
      sql`${table.htmlUrl} ~ '^https://github[.]com/'`
    ),

    check(
      "github_app_repositories_default_branch_check",
      sql`${table.defaultBranch} IS NULL
        OR length(${table.defaultBranch}) <= 255`
    ),

    check(
      "github_app_repositories_generation_check",
      sql`${table.lastSeenSyncGeneration} > 0`
    )
  ]
);

// -----------------------------------------------------------------------------
// GitHub App connection states
// -----------------------------------------------------------------------------

/**
 * Short-lived, single-use records for the GitHub App installation flow.
 *
 * stateHash stores only a SHA-256 digest of the browser state.
 *
 * The PKCE verifier is retained only while the OAuth callback is pending.
 * Temporary GitHub access tokens are never persisted here.
 *
 * State transitions:
 *   installation -> oauth -> processing -> deleted
 */
export const githubAppConnectionStates = pgTable(
  "github_app_connection_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    stateHash: text("state_hash").notNull(),

    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, {
        onDelete: "cascade"
      }),

    userId: text("user_id")
      .notNull()
      .references(() => user.id, {
        onDelete: "cascade"
      }),

    stage: text("stage")
      .$type<GithubAppConnectionStage>()
      .notNull()
      .default("installation"),

    // Untrusted until verified against the GitHub user's installations.
    installationId: text("installation_id"),

    // Temporary PKCE verifier, needed for the OAuth code exchange.
    codeVerifier: text("code_verifier"),

    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    uniqueIndex("github_app_connection_states_state_hash_uq")
      .on(table.stateHash),

    index("github_app_connection_states_expiry_idx")
      .on(table.expiresAt),

    index("github_app_connection_states_user_workspace_idx")
      .on(table.userId, table.workspaceId),

    check(
      "github_app_connection_states_state_hash_check",
      sql`${table.stateHash} ~ '^[a-f0-9]{64}$'`
    ),

    check(
      "github_app_connection_states_stage_check",
      sql`${table.stage} IN ('installation', 'oauth', 'processing')`
    ),

    check(
      "github_app_connection_states_transition_check",
      sql`(
        ${table.stage} = 'installation'
        AND ${table.installationId} IS NULL
        AND ${table.codeVerifier} IS NULL
      ) OR (
        ${table.stage} IN ('oauth', 'processing')
        AND ${table.installationId} IS NOT NULL
        AND ${table.codeVerifier} IS NOT NULL
      )`
    ),

    check(
      "github_app_connection_states_installation_id_check",
      sql`${table.installationId} IS NULL
        OR ${table.installationId} ~ '^[1-9][0-9]{0,29}$'`
    ),

    check(
      "github_app_connection_states_pkce_verifier_check",
      sql`${table.codeVerifier} IS NULL
        OR length(${table.codeVerifier}) BETWEEN 43 AND 128`
    ),

    check(
      "github_app_connection_states_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`
    )
  ]
);

// -----------------------------------------------------------------------------
// Monitored endpoints
// -----------------------------------------------------------------------------

/**
 * Every monitored endpoint belongs to exactly one workspace.
 *
 * URL safety must also be enforced by the application before
 * any network request is made.
 */
export const monitoredEndpoints = pgTable(
  "monitored_endpoints",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id),

    name: text("name").notNull(),

    url: text("url").notNull(),

    intervalSeconds: integer("interval_seconds")
      .notNull()
      .default(60),

    enabled: boolean("enabled")
      .notNull()
      .default(true),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    // The same URL may be monitored by different workspaces,
    // but only once inside each workspace.
    uniqueIndex("monitored_endpoints_workspace_url_uq").on(
      table.workspaceId,
      table.url
    ),

    index("monitored_endpoints_workspace_idx").on(
      table.workspaceId
    ),

    index("monitored_endpoints_enabled_idx").on(
      table.enabled
    ),

    check(
      "monitored_endpoints_name_check",
      sql`length(trim(${table.name})) BETWEEN 1 AND 100`
    ),

    check(
      "monitored_endpoints_https_url_check",
      sql`${table.url} LIKE 'https://%'`
    ),

    check(
      "monitored_endpoints_interval_check",
      sql`${table.intervalSeconds} BETWEEN 30 AND 3600`
    )
  ]
);

// -----------------------------------------------------------------------------
// Endpoint deployment sources
// -----------------------------------------------------------------------------

/**
 * Explicitly associates a monitored endpoint with a GitHub repository
 * and deployment environment.
 *
 * V1 supports one active deployment source per endpoint.
 *
 * Historical mappings are retained after retirement so that past
 * deployments can be evaluated against the mapping active at that time.
 *
 * Endpoints without a mapping can still generate health incidents,
 * but cannot receive deployment correlation.
 */
export const endpointDeploymentSources = pgTable(
  "endpoint_deployment_sources",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    endpointId: bigint("endpoint_id", { mode: "number" })
      .notNull()
      .references(() => monitoredEndpoints.id, {
        onDelete: "cascade"
      }),

    // Verified GitHub App installation that supplied this repository.
    //
    // Nullable to preserve historical mappings created before
    // installation provenance was recorded.
    // New mappings must always populate this field.
    installationRecordId: uuid("installation_record_id").references(
      () => githubAppInstallations.id,
      {
        onDelete: "restrict"
      }
    ),

    repositoryId: text("repository_id").notNull(),

    repositoryFullName: text("repository_full_name").notNull(),

    environment: text("environment").notNull(),
    // Selected GitHub Actions workflow responsible for production deployment.
// Nullable only for historical mappings created before workflow attribution.
    productionWorkflowId: text("production_workflow_id"),

    productionWorkflowPath: text("production_workflow_path"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    // NULL means this mapping is currently active.
    // A timestamp means this mapping has been retired.
    retiredAt: timestamp("retired_at", {
      withTimezone: true,
      mode: "date"
    })
  },
  (table) => [
    // Only one active deployment source per endpoint.
    // Retired mappings remain available for historical investigations.
    uniqueIndex(
      "endpoint_deployment_sources_one_active_per_endpoint_uq"
    )
      .on(table.endpointId)
      .where(sql`${table.retiredAt} IS NULL`),

    // Supports repository and environment matching.
    index("endpoint_deployment_sources_repo_env_idx").on(
      table.repositoryId,
      table.environment
    ),

    // Supports provenance-aware repository correlation.
    index(
      "endpoint_deployment_sources_installation_repo_idx"
    ).on(
      table.installationRecordId,
      table.repositoryId
    ),

    // Supports mapping history lookup for an endpoint.
    index("endpoint_deployment_sources_endpoint_history_idx").on(
      table.endpointId,
      table.createdAt,
      table.retiredAt
    ),

    check(
      "endpoint_deployment_sources_repository_id_check",
      sql`length(trim(${table.repositoryId})) BETWEEN 1 AND 30`
    ),

    check(
      "endpoint_deployment_sources_repository_name_check",
      sql`length(trim(${table.repositoryFullName})) BETWEEN 1 AND 255`
    ),

    check(
      "endpoint_deployment_sources_environment_check",
      sql`length(trim(${table.environment})) BETWEEN 1 AND 100`
    ),


    check(
  "endpoint_deployment_sources_workflow_selection_check",
  sql`(
    (
      ${table.productionWorkflowId} IS NULL
      AND ${table.productionWorkflowPath} IS NULL
    )
    OR (
      ${table.productionWorkflowId} IS NOT NULL
      AND ${table.productionWorkflowPath} IS NOT NULL
      AND ${table.productionWorkflowId} ~ '^[1-9][0-9]{0,29}$'
      AND length(trim(${table.productionWorkflowPath})) BETWEEN 1 AND 500
    )
    )`
  ),







    check(
      "endpoint_deployment_sources_retirement_check",
      sql`${table.retiredAt} IS NULL OR ${table.retiredAt} >= ${table.createdAt}`
    )
  ]
);

// -----------------------------------------------------------------------------
// Health-check results
// -----------------------------------------------------------------------------

/**
 * One immutable record per completed health-check attempt.
 *
 * Store stable failure codes, not raw exceptions or response bodies.
 * Incident state is derived from these persisted observations.
 */
export const healthCheckResults = pgTable(
  "health_check_results",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    endpointId: bigint("endpoint_id", { mode: "number" })
      .notNull()
      .references(() => monitoredEndpoints.id),

    checkedAt: timestamp("checked_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    outcome: text("outcome")
      .$type<HealthCheckOutcome>()
      .notNull(),

    httpStatus: integer("http_status"),

    latencyMs: integer("latency_ms").notNull(),

    failureCode: text("failure_code")
  },
  (table) => [
    index("health_check_results_endpoint_checked_idx").on(
      table.endpointId,
      table.checkedAt
    ),

    // Required as the referenced unique key for incident composite FKs.
    // Ensures an incident can only reference observations from its endpoint.
    uniqueIndex("health_check_results_endpoint_id_id_uq").on(
      table.endpointId,
      table.id
    ),

    check(
      "health_check_results_outcome_check",
      sql`${table.outcome} IN ('healthy', 'unhealthy')`
    ),

    check(
      "health_check_results_latency_check",
      sql`${table.latencyMs} >= 0`
    ),

    check(
      "health_check_results_http_status_check",
      sql`${table.httpStatus} IS NULL OR ${table.httpStatus} BETWEEN 100 AND 599`
    )
  ]
);

// -----------------------------------------------------------------------------
// Incidents
// -----------------------------------------------------------------------------

/**
 * A health incident represents one confirmed unhealthy episode.
 *
 * Opening policy:
 * - First unhealthy observation establishes startedAt.
 * - Second consecutive unhealthy observation confirms the incident.
 *
 * Recovery policy:
 * - First healthy observation establishes recoveredAt.
 * - Second consecutive healthy observation resolves the incident.
 *
 * Raw observations remain immutable in health_check_results.
 * This table stores the incident lifecycle and its confirming evidence.
 *
 * Composite foreign keys ensure every referenced health-check result
 * belongs to the same endpoint as the incident.
 *
 * Deployment associations are derived separately from persisted
 * deployment evidence and endpoint deployment-source mappings.
 */
export const incidents = pgTable(
  "incidents",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),

    endpointId: bigint("endpoint_id", { mode: "number" })
      .notNull()
      .references(() => monitoredEndpoints.id, {
        onDelete: "cascade"
      }),

    status: text("status")
      .$type<IncidentStatus>()
      .notNull()
      .default("open"),

    // First unhealthy observation in the episode.
    firstFailureResultId: bigint(
      "first_failure_result_id",
      { mode: "number" }
    ).notNull(),

    // Second consecutive unhealthy observation that confirms the incident.
    confirmingFailureResultId: bigint(
      "confirming_failure_result_id",
      { mode: "number" }
    ).notNull(),

    // First healthy observation after the incident.
    firstRecoveryResultId: bigint(
      "first_recovery_result_id",
      { mode: "number" }
    ),

    // Second healthy observation that confirms recovery.
    confirmingRecoveryResultId: bigint(
      "confirming_recovery_result_id",
      { mode: "number" }
    ),

    // Timestamp of the first unhealthy observation.
    startedAt: timestamp("started_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),

    // Timestamp at which the second unhealthy observation confirmed it.
    detectedAt: timestamp("detected_at", {
      withTimezone: true,
      mode: "date"
    }).notNull(),

    // Timestamp of the first healthy observation after the incident.
    recoveredAt: timestamp("recovered_at", {
      withTimezone: true,
      mode: "date"
    }),

    // Timestamp at which the second healthy observation confirmed recovery.
    resolvedAt: timestamp("resolved_at", {
      withTimezone: true,
      mode: "date"
    }),

    // When the email about each change was claimed for sending.
    openedAlertAt: timestamp("opened_alert_at", {
      withTimezone: true,
      mode: "date"
    }),

    resolvedAlertAt: timestamp("resolved_alert_at", {
      withTimezone: true,
      mode: "date"
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date"
    })
      .notNull()
      .defaultNow()
  },
  (table) => [
    // Prevent multiple simultaneously open incidents for one endpoint.
    uniqueIndex("incidents_one_open_per_endpoint_uq")
      .on(table.endpointId)
      .where(sql`${table.status} = 'open'`),

    index("incidents_endpoint_started_idx").on(
      table.endpointId,
      table.startedAt
    ),

    // Each failure observation must belong to this incident's endpoint.
    foreignKey({
      name: "incidents_first_failure_same_endpoint_fk",
      columns: [
        table.endpointId,
        table.firstFailureResultId
      ],
      foreignColumns: [
        healthCheckResults.endpointId,
        healthCheckResults.id
      ]
    }),

    foreignKey({
      name: "incidents_confirming_failure_same_endpoint_fk",
      columns: [
        table.endpointId,
        table.confirmingFailureResultId
      ],
      foreignColumns: [
        healthCheckResults.endpointId,
        healthCheckResults.id
      ]
    }),

    // Recovery evidence must also belong to this incident's endpoint.
    // Nullable result IDs are allowed while the incident remains open.
    foreignKey({
      name: "incidents_first_recovery_same_endpoint_fk",
      columns: [
        table.endpointId,
        table.firstRecoveryResultId
      ],
      foreignColumns: [
        healthCheckResults.endpointId,
        healthCheckResults.id
      ]
    }),

    foreignKey({
      name: "incidents_confirming_recovery_same_endpoint_fk",
      columns: [
        table.endpointId,
        table.confirmingRecoveryResultId
      ],
      foreignColumns: [
        healthCheckResults.endpointId,
        healthCheckResults.id
      ]
    }),

    check(
      "incidents_status_check",
      sql`${table.status} IN ('open', 'resolved')`
    ),

    // Open incidents must not contain recovery evidence.
    // Resolved incidents must contain complete recovery evidence.
    check(
      "incidents_lifecycle_check",
      sql`(
        ${table.status} = 'open'
        AND ${table.firstRecoveryResultId} IS NULL
        AND ${table.confirmingRecoveryResultId} IS NULL
        AND ${table.recoveredAt} IS NULL
        AND ${table.resolvedAt} IS NULL
      ) OR (
        ${table.status} = 'resolved'
        AND ${table.firstRecoveryResultId} IS NOT NULL
        AND ${table.confirmingRecoveryResultId} IS NOT NULL
        AND ${table.recoveredAt} IS NOT NULL
        AND ${table.resolvedAt} IS NOT NULL
      )`
    ),

    check(
      "incidents_failure_evidence_distinct_check",
      sql`${table.firstFailureResultId} <> ${table.confirmingFailureResultId}`
    ),

    check(
      "incidents_recovery_evidence_distinct_check",
      sql`${table.firstRecoveryResultId} IS NULL
        OR ${table.firstRecoveryResultId} <> ${table.confirmingRecoveryResultId}`
    ),

    check(
      "incidents_time_order_check",
      sql`${table.startedAt} <= ${table.detectedAt}
        AND (
          ${table.status} = 'open'
          OR (
            ${table.detectedAt} <= ${table.recoveredAt}
            AND ${table.recoveredAt} <= ${table.resolvedAt}
          )
        )`
    )
  ]
);

// -----------------------------------------------------------------------------
// Better Auth authentication tables and relations
// -----------------------------------------------------------------------------

export * from "./auth-schema.js";
