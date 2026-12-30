
import {
  and,
  asc,
  count,
  desc,
  eq,
  isNull,
  lt,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  endpointDeploymentSources,
  githubAppInstallations,
  githubAppRepositories,
  healthCheckResults,
  monitoredEndpoints,
  workspaces
} from "./schema.js";

/** Anyone can sign in, so one workspace can't use up the shared checker. */
export const MAX_ACTIVE_ENDPOINTS = 10;

export class EndpointLimitError extends Error {
  constructor() {
    super("endpoint_limit_reached");
    this.name = "EndpointLimitError";
  }
}

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export type WorkspaceEndpoint =
  typeof monitoredEndpoints.$inferSelect;

export type WorkspaceEndpointDeploymentSource =
  typeof endpointDeploymentSources.$inferSelect;

export interface NewWorkspaceEndpoint {
  workspaceId: string;
  name: string;
  url: string;
  intervalSeconds: number;
}

export interface WorkspaceEndpointChanges {
  name?: string;
  intervalSeconds?: number;
  enabled?: boolean;
}

export interface ListEndpointHealthHistoryInput {
  endpointId: number;
  workspaceId: string;
  limit: number;
  cursor?: number;
}

export interface ConfigureDeploymentSourceInput {
  endpointId: number;
  workspaceId: string;
  installationId: string;
  repositoryId: string;
  environment: string;

  // Workflow identity verified against GitHub by the caller.
  // The path must come from GitHub's response, never from the client.
  productionWorkflowId: string;
  productionWorkflowPath: string;
}

export type ConfigureDeploymentSourceResult =
  | {
      status: "endpoint_not_found";
    }
  | {
      status: "installation_not_found";
    }
  | {
      status: "installation_not_active";
    }
  | {
      status: "repository_not_available";
    }
  | {
      status: "configured";
      deploymentSource: WorkspaceEndpointDeploymentSource;
      replaced: boolean;
    };

export type RetireDeploymentSourceResult =
  | {
      status: "endpoint_not_found";
    }
  | {
      status: "deployment_source_not_found";
    }
  | {
      status: "retired";
      deploymentSource: WorkspaceEndpointDeploymentSource;
    };

/**
 * Repository for user-facing monitored endpoint operations.
 *
 * Every operation requires a workspace ID.
 * The global health-check scheduler continues using
 * DrizzleHealthCheckRepository independently.
 *
 * Deployment-source operations:
 * - Are restricted to endpoints belonging to the supplied workspace.
 * - Validate GitHub repositories through that workspace's installation.
 * - Preserve historical deployment-source mappings.
 * - Serialize replacement and retirement using endpoint row locks.
 */
export class DrizzleWorkspaceEndpointRepository {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  // ---------------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------------

  private validateEndpointId(endpointId: number): void {
    if (
      !Number.isSafeInteger(endpointId) ||
      endpointId <= 0
    ) {
      throw new RangeError(
        "endpointId must be a positive safe integer"
      );
    }
  }

  private validateDeploymentSourceInput(
    input: ConfigureDeploymentSourceInput
  ): void {
    if (
      typeof input.workspaceId !== "string" ||
      input.workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    if (
      !/^[1-9]\d{0,29}$/.test(input.installationId)
    ) {
      throw new TypeError(
        "Invalid GitHub installation ID"
      );
    }

    if (
      !/^[1-9]\d{0,29}$/.test(input.repositoryId)
    ) {
      throw new TypeError(
        "Invalid GitHub repository ID"
      );
    }

    if (
      typeof input.environment !== "string" ||
      input.environment.trim().length < 1 ||
      input.environment.trim().length > 100
    ) {
      throw new TypeError(
        "Invalid deployment environment"
      );
    }

    if (
      typeof input.productionWorkflowId !== "string" ||
      !/^[1-9]\d{0,29}$/.test(input.productionWorkflowId)
    ) {
      throw new TypeError(
        "Invalid production workflow ID"
      );
    }

    if (
      typeof input.productionWorkflowPath !== "string" ||
      input.productionWorkflowPath.trim().length < 1 ||
      input.productionWorkflowPath.trim().length > 500
    ) {
      throw new TypeError(
        "Invalid production workflow path"
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Endpoint creation
  // ---------------------------------------------------------------------------

  /**
   * Throws when the workspace already checks as many endpoints as it may.
   *
   * Locks the workspace row until the transaction ends, so simultaneous
   * requests can't pass the limit together.
   */
  private async assertBelowActiveLimit(
    tx: Pick<NodePgDatabase<typeof schema>, "select">,
    workspaceId: string
  ): Promise<void> {
    await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("no key update");

    const [active] = await tx
      .select({ total: count() })
      .from(monitoredEndpoints)
      .where(
        and(
          eq(monitoredEndpoints.workspaceId, workspaceId),
          eq(monitoredEndpoints.enabled, true)
        )
      );

    if ((active?.total ?? 0) >= MAX_ACTIVE_ENDPOINTS) {
      throw new EndpointLimitError();
    }
  }

  /**
   * Creates an enabled endpoint inside the specified workspace.
   *
   * Throws EndpointLimitError at MAX_ACTIVE_ENDPOINTS.
   */
  async createForWorkspace(
    input: NewWorkspaceEndpoint
  ): Promise<WorkspaceEndpoint> {
    const [created] = await this.db.transaction(async (tx) => {
      await this.assertBelowActiveLimit(tx, input.workspaceId);

      return tx
        .insert(monitoredEndpoints)
        .values({
          workspaceId: input.workspaceId,
          name: input.name,
          url: input.url,
          intervalSeconds: input.intervalSeconds,
          enabled: true
        })
        .returning();
    });

    if (!created) {
      throw new Error("Monitored endpoint was not created");
    }

    return created;
  }

  // ---------------------------------------------------------------------------
  // Endpoint listing
  // ---------------------------------------------------------------------------

  /**
   * Returns only endpoints owned by the specified workspace.
   */
  async listForWorkspace(
    workspaceId: string
  ): Promise<WorkspaceEndpoint[]> {
    return this.db
      .select()
      .from(monitoredEndpoints)
      .where(
        eq(monitoredEndpoints.workspaceId, workspaceId)
      )
      .orderBy(asc(monitoredEndpoints.id));
  }

  // ---------------------------------------------------------------------------
  // Endpoint lookup
  // ---------------------------------------------------------------------------

  /**
   * Looks up an endpoint using both its ID and workspace ID.
   *
   * Returns null for endpoints belonging to other workspaces.
   */
  async findByIdForWorkspace(
    endpointId: number,
    workspaceId: string
  ): Promise<WorkspaceEndpoint | null> {
    this.validateEndpointId(endpointId);

    const [endpoint] = await this.db
      .select()
      .from(monitoredEndpoints)
      .where(
        and(
          eq(monitoredEndpoints.id, endpointId),
          eq(monitoredEndpoints.workspaceId, workspaceId)
        )
      )
      .limit(1);

    return endpoint ?? null;
  }

  // ---------------------------------------------------------------------------
  // Endpoint updates
  // ---------------------------------------------------------------------------

  /**
   * Updates an endpoint only if it belongs to the specified workspace.
   *
   * URL changes are deliberately excluded until the application
   * has a dedicated SSRF-safe endpoint update service.
   */

    // ---------------------------------------------------------------------------
  // Health-check history
  // ---------------------------------------------------------------------------

  /**
   * Returns paginated health-check history for an endpoint.
   *
   * Workspace ownership is verified before health history is queried.
   *
   * Pagination:
   * - Newest persisted observations first.
   * - Uses the health-check ID as a stable cursor.
   * - Fetches one additional record to determine whether another page exists.
   *
   * Disabled endpoints retain their health history.
   *
   * Returns null when the endpoint does not belong to the workspace.
   */
  async listHealthHistoryForWorkspace(
    input: ListEndpointHealthHistoryInput
  ) {
    this.validateEndpointId(input.endpointId);

    if (
      typeof input.workspaceId !== "string" ||
      input.workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    if (
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 100
    ) {
      throw new RangeError(
        "limit must be an integer between 1 and 100"
      );
    }

    if (
      input.cursor !== undefined &&
      (
        !Number.isSafeInteger(input.cursor) ||
        input.cursor <= 0
      )
    ) {
      throw new RangeError(
        "cursor must be a positive safe integer"
      );
    }

    // Verify endpoint ownership before exposing its history.
    const endpoint = await this.findByIdForWorkspace(
      input.endpointId,
      input.workspaceId
    );

    if (!endpoint) {
      return null;
    }

    const conditions = [
      eq(
        healthCheckResults.endpointId,
        input.endpointId
      ),
      ...(input.cursor === undefined
        ? []
        : [
            lt(
              healthCheckResults.id,
              input.cursor
            )
          ])
    ];

    const rows = await this.db
      .select({
        id: healthCheckResults.id,
        endpointId: healthCheckResults.endpointId,
        checkedAt: healthCheckResults.checkedAt,
        outcome: healthCheckResults.outcome,
        httpStatus: healthCheckResults.httpStatus,
        latencyMs: healthCheckResults.latencyMs,
        failureCode: healthCheckResults.failureCode
      })
      .from(healthCheckResults)
      .where(
        and(...conditions)
      )
      .orderBy(
        desc(healthCheckResults.id)
      )
      .limit(input.limit + 1);

    const hasMore = rows.length > input.limit;

    const healthChecks = rows.slice(
      0,
      input.limit
    );

    const lastHealthCheck =
      healthChecks[healthChecks.length - 1];

    return {
      healthChecks,

      page: {
        limit: input.limit,

        hasMore,

        nextCursor:
          hasMore && lastHealthCheck
            ? String(lastHealthCheck.id)
            : null
      }
    };
  }

 async updateForWorkspace(
     endpointId: number,
     workspaceId: string,
     changes: WorkspaceEndpointChanges
   ): Promise<WorkspaceEndpoint | null> {
     this.validateEndpointId(endpointId);

    if (Object.keys(changes).length === 0) {
      throw new TypeError(
        "At least one endpoint field must be provided"
      );
    }

    const target = and(
      eq(monitoredEndpoints.id, endpointId),
      eq(monitoredEndpoints.workspaceId, workspaceId)
    );

    const [updated] = await this.db.transaction(async (tx) => {
      if (changes.enabled) {
        const [paused] = await tx
          .select({ id: monitoredEndpoints.id })
          .from(monitoredEndpoints)
          .where(and(target, eq(monitoredEndpoints.enabled, false)));

        // Resuming adds an active endpoint, just like creating one.
        if (paused) {
          await this.assertBelowActiveLimit(tx, workspaceId);
        }
      }

      return tx
        .update(monitoredEndpoints)
        .set(changes)
        .where(target)
        .returning();
    });

    return updated ?? null;
  }

  // ---------------------------------------------------------------------------
  // Endpoint disabling
  // ---------------------------------------------------------------------------

  /**
   * Disables an endpoint without deleting its health history.
   */
  async disableForWorkspace(
    endpointId: number,
    workspaceId: string
  ): Promise<WorkspaceEndpoint | null> {
    return this.updateForWorkspace(
      endpointId,
      workspaceId,
      { enabled: false }
    );
  }

  // ---------------------------------------------------------------------------
  // Deployment-source history
  // ---------------------------------------------------------------------------

  /**
   * Returns the complete deployment-source history for an endpoint.
   *
   * Returns null when the endpoint does not belong to the workspace.
   *
   * Retired mappings remain visible for historical investigations.
   */
  async listDeploymentSourcesForWorkspace(
    endpointId: number,
    workspaceId: string
  ): Promise<WorkspaceEndpointDeploymentSource[] | null> {
    const endpoint = await this.findByIdForWorkspace(
      endpointId,
      workspaceId
    );

    if (!endpoint) {
      return null;
    }

    return this.db
      .select()
      .from(endpointDeploymentSources)
      .where(
        eq(
          endpointDeploymentSources.endpointId,
          endpointId
        )
      )
      .orderBy(
        asc(endpointDeploymentSources.createdAt),
        asc(endpointDeploymentSources.id)
      );
  }

  // ---------------------------------------------------------------------------
  // Configure or replace deployment source
  // ---------------------------------------------------------------------------

  /**
   * Configures the active GitHub deployment source for an endpoint.
   *
   * Installation and repository validation:
   * - Installation must belong to the requested workspace.
   * - Installation must be active.
   * - Repository must belong to that installation.
   * - Repository must not have been removed, archived or disabled.
   *
   * Replacement:
   * - Locks the endpoint to serialize configuration changes.
   * - Retires the existing active mapping.
   * - Creates its replacement inside the same transaction.
   * - Uses one database timestamp for both history boundaries.
   *
   * Repeating the same configuration is idempotent. Changing only the
   * production workflow creates a new mapping version, including when the
   * active mapping predates workflow attribution and has no workflow.
   */
  async configureDeploymentSourceForWorkspace(
    input: ConfigureDeploymentSourceInput
  ): Promise<ConfigureDeploymentSourceResult> {
    this.validateEndpointId(input.endpointId);
    this.validateDeploymentSourceInput(input);

    const environment = input.environment.trim();

    const productionWorkflowId = input.productionWorkflowId;

    const productionWorkflowPath =
      input.productionWorkflowPath.trim();

    return this.db.transaction(async (tx) => {
      // -----------------------------------------------------------------------
      // 1. Lock and validate the endpoint.
      // -----------------------------------------------------------------------

      const [endpoint] = await tx
        .select({
          id: monitoredEndpoints.id
        })
        .from(monitoredEndpoints)
        .where(
          and(
            eq(
              monitoredEndpoints.id,
              input.endpointId
            ),
            eq(
              monitoredEndpoints.workspaceId,
              input.workspaceId
            )
          )
        )
        .for("update")
        .limit(1);

      if (!endpoint) {
        return {
          status: "endpoint_not_found"
        };
      }

      // -----------------------------------------------------------------------
      // 2. Lock and validate the GitHub App installation.
      // -----------------------------------------------------------------------

      const [installation] = await tx
        .select({
          id: githubAppInstallations.id,
          status: githubAppInstallations.status
        })
        .from(githubAppInstallations)
        .where(
          and(
            eq(
              githubAppInstallations.workspaceId,
              input.workspaceId
            ),
            eq(
              githubAppInstallations.installationId,
              input.installationId
            )
          )
        )
        .for("share")
        .limit(1);

      if (!installation) {
        return {
          status: "installation_not_found"
        };
      }

      if (installation.status !== "active") {
        return {
          status: "installation_not_active"
        };
      }

      // -----------------------------------------------------------------------
      // 3. Lock and validate the synchronized repository record.
      // -----------------------------------------------------------------------

      const [repository] = await tx
        .select({
          repositoryId: githubAppRepositories.repositoryId,
          fullName: githubAppRepositories.fullName
        })
        .from(githubAppRepositories)
        .where(
          and(
            eq(
              githubAppRepositories.installationRecordId,
              installation.id
            ),
            eq(
              githubAppRepositories.repositoryId,
              input.repositoryId
            ),
            isNull(
              githubAppRepositories.removedAt
            ),
            eq(
              githubAppRepositories.archived,
              false
            ),
            eq(
              githubAppRepositories.disabled,
              false
            )
          )
        )
        .for("share")
        .limit(1);

      if (!repository) {
        return {
          status: "repository_not_available"
        };
      }

      // -----------------------------------------------------------------------
      // 4. Lock the existing active mapping, if present.
      // -----------------------------------------------------------------------

      const [activeMapping] = await tx
        .select()
        .from(endpointDeploymentSources)
        .where(
          and(
            eq(
              endpointDeploymentSources.endpointId,
              input.endpointId
            ),
            isNull(
              endpointDeploymentSources.retiredAt
            )
          )
        )
        .for("update")
        .limit(1);

      // -----------------------------------------------------------------------
      // 5. Make identical configuration idempotent.
      // -----------------------------------------------------------------------

      if (
        activeMapping &&
        activeMapping.installationRecordId === installation.id &&
        activeMapping.repositoryId === repository.repositoryId &&
        activeMapping.environment === environment &&
        activeMapping.productionWorkflowId ===
          productionWorkflowId &&
        activeMapping.productionWorkflowPath ===
          productionWorkflowPath
      ) {
        return {
          status: "configured",
          deploymentSource: activeMapping,
          replaced: false
        };
      }

      // -----------------------------------------------------------------------
      // 6. Obtain one correctly decoded database timestamp.
      // -----------------------------------------------------------------------

      const [transition] = await tx
        .select({
          timestamp: sql<Date>`clock_timestamp()`.mapWith(
            endpointDeploymentSources.createdAt
          )
        })
        .from(monitoredEndpoints)
        .where(
          and(
            eq(
              monitoredEndpoints.id,
              input.endpointId
            ),
            eq(
              monitoredEndpoints.workspaceId,
              input.workspaceId
            )
          )
        )
        .limit(1);

      if (!transition) {
        throw new Error(
          "Unable to obtain deployment-source transition timestamp"
        );
      }

      const transitionTimestamp = transition.timestamp;

      // -----------------------------------------------------------------------
      // 7. Retire the previous mapping.
      // -----------------------------------------------------------------------

      if (activeMapping) {
        const [retired] = await tx
          .update(endpointDeploymentSources)
          .set({
            retiredAt: transitionTimestamp
          })
          .where(
            and(
              eq(
                endpointDeploymentSources.id,
                activeMapping.id
              ),
              isNull(
                endpointDeploymentSources.retiredAt
              )
            )
          )
          .returning({
            id: endpointDeploymentSources.id
          });

        if (!retired) {
          throw new Error(
            "Existing deployment source could not be retired"
          );
        }
      }

      // -----------------------------------------------------------------------
      // 8. Create the new active mapping.
      // -----------------------------------------------------------------------

      const [created] = await tx
        .insert(endpointDeploymentSources)
        .values({
          endpointId: input.endpointId,
          installationRecordId: installation.id,
          repositoryId: repository.repositoryId,
          repositoryFullName: repository.fullName,
          environment,
          productionWorkflowId,
          productionWorkflowPath,
          createdAt: transitionTimestamp,
          retiredAt: null
        })
        .returning();

      if (!created) {
        throw new Error(
          "Deployment source was not created"
        );
      }

      return {
        status: "configured",
        deploymentSource: created,
        replaced: activeMapping !== undefined
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Retire active deployment source
  // ---------------------------------------------------------------------------

  /**
   * Retires the active deployment source without deleting its history.
   *
   * Repeated retirement attempts return deployment_source_not_found.
   */
  async retireDeploymentSourceForWorkspace(
    endpointId: number,
    workspaceId: string
  ): Promise<RetireDeploymentSourceResult> {
    this.validateEndpointId(endpointId);

    if (
      typeof workspaceId !== "string" ||
      workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    return this.db.transaction(async (tx) => {
      // -----------------------------------------------------------------------
      // 1. Lock and validate the endpoint.
      // -----------------------------------------------------------------------

      const [endpoint] = await tx
        .select({
          id: monitoredEndpoints.id
        })
        .from(monitoredEndpoints)
        .where(
          and(
            eq(
              monitoredEndpoints.id,
              endpointId
            ),
            eq(
              monitoredEndpoints.workspaceId,
              workspaceId
            )
          )
        )
        .for("update")
        .limit(1);

      if (!endpoint) {
        return {
          status: "endpoint_not_found"
        };
      }

      // -----------------------------------------------------------------------
      // 2. Lock the active mapping.
      // -----------------------------------------------------------------------

      const [activeMapping] = await tx
        .select()
        .from(endpointDeploymentSources)
        .where(
          and(
            eq(
              endpointDeploymentSources.endpointId,
              endpointId
            ),
            isNull(
              endpointDeploymentSources.retiredAt
            )
          )
        )
        .for("update")
        .limit(1);

      if (!activeMapping) {
        return {
          status: "deployment_source_not_found"
        };
      }

      // -----------------------------------------------------------------------
      // 3. Obtain a correctly decoded database timestamp.
      // -----------------------------------------------------------------------

      const [transition] = await tx
        .select({
          timestamp: sql<Date>`clock_timestamp()`.mapWith(
            endpointDeploymentSources.createdAt
          )
        })
        .from(monitoredEndpoints)
        .where(
          and(
            eq(
              monitoredEndpoints.id,
              endpointId
            ),
            eq(
              monitoredEndpoints.workspaceId,
              workspaceId
            )
          )
        )
        .limit(1);

      if (!transition) {
        throw new Error(
          "Unable to obtain deployment-source retirement timestamp"
        );
      }

      // -----------------------------------------------------------------------
      // 4. Retire the mapping.
      // -----------------------------------------------------------------------

      const [retired] = await tx
        .update(endpointDeploymentSources)
        .set({
          retiredAt: transition.timestamp
        })
        .where(
          and(
            eq(
              endpointDeploymentSources.id,
              activeMapping.id
            ),
            isNull(
              endpointDeploymentSources.retiredAt
            )
          )
        )
        .returning();

      if (!retired) {
        throw new Error(
          "Deployment source could not be retired"
        );
      }

      return {
        status: "retired",
        deploymentSource: retired
      };
    });
  }
}
