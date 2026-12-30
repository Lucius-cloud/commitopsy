import {
  and,
  asc,
  eq,
  exists,
  gt,
  isNotNull,
  isNull,
  not,
  sql
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";
import {
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  user,
  workspaceMembers,
  workspaces
} from "./schema.js";

export type AlertKind = "opened" | "resolved";

export interface IncidentAlert {
  kind: AlertKind;
  incidentId: number;
  recipient: string;
  workspaceId: string;
  workspaceName: string;
  endpointName: string;
  endpointUrl: string;
  startedAt: Date;
  recoveredAt: Date | null;
  failureCode: string | null;
  httpStatus: number | null;
}

/** Older changes are no longer news, for example after the server was down. */
const NEWS_WINDOW = sql`now() - interval '1 hour'`;

/** One endpoint that keeps failing and recovering can't fill an inbox. */
const REPEAT_WINDOW = sql`now() - interval '30 minutes'`;

const claimColumn = {
  opened: incidents.openedAlertAt,
  resolved: incidents.resolvedAlertAt
};

const claimValue = (kind: AlertKind, value: ReturnType<typeof sql> | null) =>
  kind === "opened" ? { openedAlertAt: value } : { resolvedAlertAt: value };

export class DrizzleIncidentAlertRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  /**
   * Claims the oldest alert that still has to be sent, or returns null.
   *
   * The claim commits before the email is sent, so an alert is sent once at
   * most, even if the process stops in between.
   */
  claimNext(kind: AlertKind): Promise<IncidentAlert | null> {
    return this.db.transaction(async (tx) => {
      const earlier = alias(incidents, "earlier");

      const due =
        kind === "opened"
          ? and(
              eq(incidents.status, "open"),
              gt(incidents.detectedAt, NEWS_WINDOW),
              not(
                exists(
                  tx
                    .select({ id: earlier.id })
                    .from(earlier)
                    .where(
                      and(
                        eq(earlier.endpointId, incidents.endpointId),
                        gt(earlier.openedAlertAt, REPEAT_WINDOW)
                      )
                    )
                )
              )
            )
          : // Nobody was told about the others, so their end isn't news.
            and(
              isNotNull(incidents.openedAlertAt),
              gt(incidents.resolvedAt, NEWS_WINDOW)
            );

      const [alert] = await tx
        .select({
          incidentId: incidents.id,
          recipient: user.email,
          workspaceId: workspaces.id,
          workspaceName: workspaces.name,
          endpointName: monitoredEndpoints.name,
          endpointUrl: monitoredEndpoints.url,
          startedAt: incidents.startedAt,
          recoveredAt: incidents.recoveredAt,
          failureCode: healthCheckResults.failureCode,
          httpStatus: healthCheckResults.httpStatus
        })
        .from(incidents)
        .innerJoin(
          healthCheckResults,
          eq(healthCheckResults.id, incidents.firstFailureResultId)
        )
        .innerJoin(
          monitoredEndpoints,
          eq(monitoredEndpoints.id, incidents.endpointId)
        )
        .innerJoin(
          workspaces,
          eq(workspaces.id, monitoredEndpoints.workspaceId)
        )
        .innerJoin(
          workspaceMembers,
          and(
            eq(workspaceMembers.workspaceId, workspaces.id),
            eq(workspaceMembers.role, "owner")
          )
        )
        .innerJoin(
          user,
          and(
            eq(user.id, workspaceMembers.userId),
            eq(user.emailVerified, true)
          )
        )
        .where(and(isNull(claimColumn[kind]), due))
        .orderBy(asc(incidents.id), asc(workspaceMembers.id))
        .limit(1)
        .for("update", { of: incidents, skipLocked: true });

      if (!alert) return null;

      await tx
        .update(incidents)
        .set(claimValue(kind, sql`now()`))
        .where(eq(incidents.id, alert.incidentId));

      return { kind, ...alert };
    });
  }

  /** Returns an alert that could not be sent, so that it is tried again. */
  async release({ kind, incidentId }: IncidentAlert): Promise<void> {
    await this.db
      .update(incidents)
      .set(claimValue(kind, null))
      .where(eq(incidents.id, incidentId));
  }
}
