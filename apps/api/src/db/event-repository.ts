
import { isDeepStrictEqual } from "node:util";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import {
  and,
  eq,
  isNull,
  or
} from "drizzle-orm";

import * as schema from "./schema.js";

import {
  githubEvents,
  githubAppInstallations,
  githubAppRepositories,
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

  // Internal installation provenance.
  // Only the verified ingestion path should populate this field

  sourceEventId?: string | null;

  deploymentId?: string | null;

  deploymentEnvironment?: string | null;

  deploymentState?: string | null;

  summary: GithubEventSummary;
}

export type GithubAppEventPersistenceResult =
  | { status: "inserted" }
  | { status: "duplicate" }
  | { status: "installation_not_authorized" }
  | { status: "repository_not_authorized" };

export interface GithubEventRepository {
  /**
   * Legacy persistence path.
   *
   * Retained for existing generic webhook integrations.
   */
  saveOnce(event: NewGithubEvent): Promise<boolean>;

  /**
   * Verifies GitHub App installation/repository ownership and persists
   * the event in the same PostgreSQL transaction.
   */
  saveOnceFromInstallation(
    event: NewGithubEvent,
    githubInstallationId: string
  ): Promise<GithubAppEventPersistenceResult>;
}

// -----------------------------------------------------------------------------
// Event identity
// -----------------------------------------------------------------------------

/**
 * Whether a stored row holds exactly the given event, apart from its
 * delivery ID and installation.
 *
 * A shared delivery or resource ID alone is not enough: the row's content is
 * about to be treated as verified, so all of it must match. A summary field
 * that the row predates counts as null, and so must be null in the event.
 */
function isSameEvent(
  stored: typeof githubEvents.$inferSelect,
  event: NewGithubEvent
): boolean {
  // Match the form in which JSONB stores the summary.
  const summary = JSON.parse(
    JSON.stringify(event.summary)
  ) as Record<string, unknown>;

  const storedSummary: Record<string, unknown> = stored.summary;

  return (
    stored.eventName === event.eventName &&
    stored.action === event.action &&
    stored.repositoryId === event.repositoryId &&
    stored.repositoryFullName === event.repositoryFullName &&
    stored.occurredAt?.getTime() === event.occurredAt?.getTime() &&
    stored.commitSha === event.commitSha &&
    stored.sourceEventId === (event.sourceEventId ?? null) &&
    stored.deploymentId === (event.deploymentId ?? null) &&
    stored.deploymentEnvironment ===
      (event.deploymentEnvironment ?? null) &&
    stored.deploymentState === (event.deploymentState ?? null) &&
    [
      ...new Set([
        ...Object.keys(summary),
        ...Object.keys(storedSummary)
      ])
    ].every((key) =>
      isDeepStrictEqual(
        storedSummary[key] ?? null,
        summary[key] ?? null
      )
    )
  );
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
   * Legacy persistence path.
   *
   * PostgreSQL independently enforces:
   * - delivery_id
   * - repository_id + event_name + source_event_id
   */
  async saveOnce(
    event: NewGithubEvent
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(githubEvents)
      .values({
        ...event,

        installationRecordId: null,

        sourceEventId:
          event.sourceEventId ?? null,

        deploymentId:
          event.deploymentId ?? null,

        deploymentEnvironment:
          event.deploymentEnvironment ?? null,

        deploymentState:
          event.deploymentState ?? null
      })
      .onConflictDoNothing()
      .returning({
        id: githubEvents.id
      });

    return inserted.length === 1;
  }

  /**
   * GitHub App webhook ingestion.
   *
   * The authorization checks and event insertion execute inside
   * one PostgreSQL transaction.
   *
   * Lock ordering:
   * 1. Installation
   * 2. Repository
   * 3. Event insertion, or the existing duplicate event
   *
   * This is consistent with repository synchronization, which locks
   * the installation before updating repository records.
   */
  async saveOnceFromInstallation(
    event: NewGithubEvent,
    githubInstallationId: string
  ): Promise<GithubAppEventPersistenceResult> {
    return this.db.transaction(
      async (tx): Promise<GithubAppEventPersistenceResult> => {
      // -----------------------------------------------------------------------
      // 1. Resolve and lock the verified installation.
      //
      // FOR SHARE prevents a concurrent status update/removal from
      // invalidating authorization before the event is persisted.
      // -----------------------------------------------------------------------

      const installations = await tx
        .select({
          id: githubAppInstallations.id,
          status: githubAppInstallations.status
        })
        .from(githubAppInstallations)
        .where(
          eq(
            githubAppInstallations.installationId,
            githubInstallationId
          )
        )
        .for("share")
        .limit(1);

      const installation = installations[0];

      if (
        !installation ||
        installation.status !== "active"
      ) {
        return {
          status: "installation_not_authorized"
        };
      }

      // -----------------------------------------------------------------------
      // 2. Verify the repository belongs to this exact installation.
      //
      // A matching repository ID under a different installation is not
      // sufficient.
      //
      // Removed and disabled repositories are rejected.
      // -----------------------------------------------------------------------

      const repositories = await tx
        .select({
          id: githubAppRepositories.id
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
              event.repositoryId
            ),
            eq(
              githubAppRepositories.disabled,
              false
            ),
            eq(
              githubAppRepositories.archived,
              false
            ),
            isNull(
              githubAppRepositories.removedAt
            )
          )
        )
        .for("share")
        .limit(1);

      if (repositories.length !== 1) {
        return {
          status: "repository_not_authorized"
        };
      }

      // -----------------------------------------------------------------------
      // 3. Persist the event with verified internal provenance.
      //
      // The installation record ID comes from PostgreSQL, never from the
      // webhook payload.
      //
      // Both existing unique event identities remain enforced.
      // -----------------------------------------------------------------------

      const inserted = await tx
        .insert(githubEvents)
        .values({
          ...event,

          installationRecordId: installation.id,

          sourceEventId:
            event.sourceEventId ?? null,

          deploymentId:
            event.deploymentId ?? null,

          deploymentEnvironment:
            event.deploymentEnvironment ?? null,

          deploymentState:
            event.deploymentState ?? null
        })
        .onConflictDoNothing()
        .returning({
          id: githubEvents.id
        });

      if (inserted.length === 1) {
        return { status: "inserted" };
      }

      // -----------------------------------------------------------------------
      // 4. Record provenance missing from a duplicate legacy event.
      //
      // The event may first have arrived without an installation. This
      // delivery is verified, so it can supply that, and nothing else.
      //
      // The delivery ID and the resource identity can conflict with two
      // different rows. It is then unclear which event this is, so neither
      // is changed. The row lock makes concurrent deliveries take turns.
      // -----------------------------------------------------------------------

      const sameDelivery = eq(
        githubEvents.deliveryId,
        event.deliveryId
      );

      const duplicates = await tx
        .select()
        .from(githubEvents)
        .where(
          event.sourceEventId
            ? or(
                sameDelivery,
                and(
                  eq(githubEvents.repositoryId, event.repositoryId),
                  eq(githubEvents.eventName, event.eventName),
                  eq(githubEvents.sourceEventId, event.sourceEventId)
                )
              )
            : sameDelivery
        )
        .orderBy(githubEvents.id)
        .for("update");

      const existing = duplicates[0];

      if (
        existing &&
        duplicates.length === 1 &&
        existing.installationRecordId === null &&
        isSameEvent(existing, event)
      ) {
        await tx
          .update(githubEvents)
          .set({ installationRecordId: installation.id })
          .where(
            and(
              eq(githubEvents.id, existing.id),
              isNull(githubEvents.installationRecordId)
            )
          );
      }

      return { status: "duplicate" };
    });
  }
}

// -----------------------------------------------------------------------------
// Read-only diagnostics
// -----------------------------------------------------------------------------

export async function findEventByDeliveryId(
  db: NodePgDatabase<typeof schema>,
  deliveryId: string
) {
  const rows = await db
    .select()
    .from(githubEvents)
    .where(
      eq(
        githubEvents.deliveryId,
        deliveryId
      )
    )
    .limit(1);

  return rows[0] ?? null;
}
