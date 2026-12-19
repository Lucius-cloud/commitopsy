
import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import {
  eq
} from "drizzle-orm";

import * as schema from "./schema.js";

import {
  githubEvents,
  type GithubEventSummary,
  type SupportedGithubEventName
} from "./schema.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface NewGithubEvent {
  deliveryId: string;

  eventName: SupportedGithubEventName;

  action: string | null;

  repositoryId: string;

  repositoryFullName: string;

  occurredAt: Date | null;

  commitSha: string | null;

  // Optional for backward compatibility with existing event producers.
  sourceEventId?: string | null;

  deploymentId?: string | null;

  deploymentEnvironment?: string | null;

  deploymentState?: string | null;

  summary: GithubEventSummary;
}

export interface GithubEventRepository {
  /**
   * Returns true only when the event is newly persisted.
   *
   * Returns false when either:
   * - The webhook delivery ID already exists.
   * - The underlying GitHub source event already exists.
   */
  saveOnce(event: NewGithubEvent): Promise<boolean>;
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

export class DrizzleGithubEventRepository
  implements GithubEventRepository
{
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  /**
   * Persists an event exactly once.
   *
   * Two independent identities are enforced by PostgreSQL:
   * - delivery_id
   * - repository_id + event_name + source_event_id
   *
   * A conflict on either unique constraint is treated as a duplicate.
   *
   * This is important because the same underlying deployment status
   * could be delivered again with a different webhook delivery ID.
   */
  async saveOnce(
    event: NewGithubEvent
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(githubEvents)
      .values({
        ...event,

        sourceEventId: event.sourceEventId ?? null,

        deploymentId: event.deploymentId ?? null,

        deploymentEnvironment:
          event.deploymentEnvironment ?? null,

        deploymentState:
          event.deploymentState ?? null
      })
      // Targetless conflict handling covers both unique identities.
      .onConflictDoNothing()
      .returning({
        id: githubEvents.id
      });

    return inserted.length === 1;
  }
}

// -----------------------------------------------------------------------------
// Read-only diagnostics
// -----------------------------------------------------------------------------

/**
 * Read-only lookup useful for webhook diagnostics.
 */
export async function findEventByDeliveryId(
  db: NodePgDatabase<typeof schema>,
  deliveryId: string
) {
  const rows = await db
    .select()
    .from(githubEvents)
    .where(
      eq(githubEvents.deliveryId, deliveryId)
    )
    .limit(1);

  return rows[0] ?? null;
}
