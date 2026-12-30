import "dotenv/config";

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import {
  DrizzleIncidentAlertRepository,
  type AlertKind
} from "../../src/db/incident-alert-repository.js";
import * as schema from "../../src/db/schema.js";
import {
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  user,
  workspaceMembers,
  workspaces
} from "../../src/db/schema.js";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");

if (
  !["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

const pool = new Pool({ connectionString: databaseUrl.href });
const database = drizzle(pool, { schema });

afterAll(() => pool.end());

type Database = NodePgDatabase<typeof schema>;

class Rollback extends Error {}

/**
 * Alerts are claimed across all workspaces. The rollback keeps a test from
 * claiming alerts of incidents that already are in this database.
 */
async function inRollback(test: (db: Database) => Promise<void>) {
  await database
    .transaction(async (tx) => {
      await test(tx as unknown as Database);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000);

async function createOwner(db: Database, emailVerified = true) {
  const id = randomUUID();
  const email = `${id}@example.invalid`;

  await db.insert(user).values({ id, name: "Owner", email, emailVerified });

  const [workspace] = await db
    .insert(workspaces)
    .values({ name: "Alert test" })
    .returning();
  await db
    .insert(workspaceMembers)
    .values({ workspaceId: workspace!.id, userId: id, role: "owner" });

  const [endpoint] = await db
    .insert(monitoredEndpoints)
    .values({
      workspaceId: workspace!.id,
      name: "Checkout API",
      url: `https://${id}.example.invalid/`,
      intervalSeconds: 60
    })
    .returning();

  return { email, workspaceId: workspace!.id, endpointId: endpoint!.id };
}

async function createIncident(
  db: Database,
  endpointId: number,
  times: { detected: number; resolved?: number },
  values: Partial<typeof incidents.$inferInsert> = {}
) {
  const check = async (healthy: boolean, minutes: number) => {
    const [result] = await db
      .insert(healthCheckResults)
      .values({
        endpointId,
        outcome: healthy ? "healthy" : "unhealthy",
        httpStatus: healthy ? 200 : 503,
        failureCode: healthy ? null : "http_error",
        latencyMs: 20,
        checkedAt: minutesAgo(minutes)
      })
      .returning();
    return result!;
  };

  const first = await check(false, times.detected + 1);
  const second = await check(false, times.detected);
  const recovery =
    times.resolved === undefined
      ? undefined
      : [
          await check(true, times.resolved + 1),
          await check(true, times.resolved)
        ];

  const [incident] = await db
    .insert(incidents)
    .values({
      endpointId,
      firstFailureResultId: first.id,
      confirmingFailureResultId: second.id,
      startedAt: first.checkedAt,
      detectedAt: second.checkedAt,
      ...(recovery && {
        status: "resolved" as const,
        firstRecoveryResultId: recovery[0]!.id,
        confirmingRecoveryResultId: recovery[1]!.id,
        recoveredAt: recovery[0]!.checkedAt,
        resolvedAt: recovery[1]!.checkedAt
      }),
      ...values
    })
    .returning();

  return incident!.id;
}

/** Claims everything that is due and returns what belongs to the test. */
async function claimAll(db: Database, kind: AlertKind, workspaceId: string) {
  const repository = new DrizzleIncidentAlertRepository(db);
  const claimed = [];

  for (;;) {
    const alert = await repository.claimNext(kind);
    if (!alert) return claimed;
    if (alert.workspaceId === workspaceId) claimed.push(alert);
  }
}

describe("incident alert claims", () => {
  it("claims a new incident once, for the verified owner", () =>
    inRollback(async (db) => {
      const owner = await createOwner(db);
      const incidentId = await createIncident(db, owner.endpointId, {
        detected: 1
      });

      expect(await claimAll(db, "opened", owner.workspaceId)).toMatchObject([
        {
          kind: "opened",
          incidentId,
          recipient: owner.email,
          endpointName: "Checkout API",
          httpStatus: 503,
          failureCode: "http_error"
        }
      ]);
      expect(await claimAll(db, "opened", owner.workspaceId)).toEqual([]);
    }));

  it("offers a released alert again", () =>
    inRollback(async (db) => {
      const owner = await createOwner(db);
      await createIncident(db, owner.endpointId, { detected: 1 });

      const [alert] = await claimAll(db, "opened", owner.workspaceId);
      await new DrizzleIncidentAlertRepository(db).release(alert!);

      expect(await claimAll(db, "opened", owner.workspaceId)).toHaveLength(1);
    }));

  it("ignores old incidents and unverified addresses", () =>
    inRollback(async (db) => {
      const owner = await createOwner(db);
      await createIncident(db, owner.endpointId, { detected: 90 });
      expect(await claimAll(db, "opened", owner.workspaceId)).toEqual([]);

      const unverified = await createOwner(db, false);
      await createIncident(db, unverified.endpointId, { detected: 1 });
      expect(await claimAll(db, "opened", unverified.workspaceId)).toEqual([]);
    }));

  it("reports an endpoint again only after 30 minutes", () =>
    inRollback(async (db) => {
      const owner = await createOwner(db);
      const earlierId = await createIncident(
        db,
        owner.endpointId,
        { detected: 20, resolved: 10 },
        { openedAlertAt: minutesAgo(20) }
      );
      await createIncident(db, owner.endpointId, { detected: 1 });
      expect(await claimAll(db, "opened", owner.workspaceId)).toEqual([]);

      await db
        .update(incidents)
        .set({ openedAlertAt: minutesAgo(31) })
        .where(eq(incidents.id, earlierId));
      expect(await claimAll(db, "opened", owner.workspaceId)).toHaveLength(1);
    }));

  it("reports a recovery only when the failure was reported", () =>
    inRollback(async (db) => {
      const owner = await createOwner(db);
      const times = { detected: 20, resolved: 1 };
      await createIncident(db, owner.endpointId, times);
      const reportedId = await createIncident(db, owner.endpointId, times, {
        openedAlertAt: minutesAgo(20)
      });

      const claimed = await claimAll(db, "resolved", owner.workspaceId);
      expect(claimed.map((alert) => alert.incidentId)).toEqual([reportedId]);
      expect(claimed[0]?.recoveredAt).toBeInstanceOf(Date);
      expect(await claimAll(db, "opened", owner.workspaceId)).toEqual([]);
    }));
});
