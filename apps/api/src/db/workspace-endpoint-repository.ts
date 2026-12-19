import {
  and,
  asc,
  eq
} from "drizzle-orm";

import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  monitoredEndpoints
} from "./schema.js";

export type WorkspaceEndpoint =
  typeof monitoredEndpoints.$inferSelect;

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

/**
 * Repository for user-facing monitored endpoint operations.
 *
 * Every operation requires a workspace ID.
 * The global health-check scheduler continues using
 * DrizzleHealthCheckRepository independently.
 */
export class DrizzleWorkspaceEndpointRepository {
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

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

  /**
   * Creates an enabled endpoint inside the specified workspace.
   */
  async createForWorkspace(
    input: NewWorkspaceEndpoint
  ): Promise<WorkspaceEndpoint> {
    const [created] = await this.db
      .insert(monitoredEndpoints)
      .values({
        workspaceId: input.workspaceId,
        name: input.name,
        url: input.url,
        intervalSeconds: input.intervalSeconds,
        enabled: true
      })
      .returning();

    if (!created) {
      throw new Error("Monitored endpoint was not created");
    }

    return created;
  }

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

  /**
   * Updates an endpoint only if it belongs to the specified workspace.
   *
   * URL changes are deliberately excluded until the application
   * has a dedicated SSRF-safe endpoint update service.
   */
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

    const [updated] = await this.db
      .update(monitoredEndpoints)
      .set(changes)
      .where(
        and(
          eq(monitoredEndpoints.id, endpointId),
          eq(monitoredEndpoints.workspaceId, workspaceId)
        )
      )
      .returning();

    return updated ?? null;
  }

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
}
