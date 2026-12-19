
import "dotenv/config";

import { createHmac, randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import request from "supertest";
import { Pool } from "pg";

import {
  and,
  asc,
  eq,
  inArray
} from "drizzle-orm";

import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  githubEvents
} from "../../src/db/schema.js";

import {
  createApp
} from "../../src/app.js";

import {
  DrizzleGithubEventRepository
} from "../../src/db/event-repository.js";

// -----------------------------------------------------------------------------
// Environment validation
// -----------------------------------------------------------------------------

/**
 * Returns a guaranteed string or throws a descriptive configuration error.
 *
 * This avoids passing string | undefined into APIs such as createHmac()
 * and createApp().
 */
function requireEnvironmentVariable(
  name: string,
  value: string | undefined,
  minimumLength = 1
): string {
  if (
    typeof value !== "string" ||
    value.length < minimumLength
  ) {
    throw new Error(
      `${name} must be configured and contain at least ${minimumLength} characters`
    );
  }

  return value;
}

const databaseUrl = requireEnvironmentVariable(
  "DATABASE_URL",
  process.env.DATABASE_URL
);

const webhookSecret = requireEnvironmentVariable(
  "GITHUB_WEBHOOK_SECRET",
  process.env.GITHUB_WEBHOOK_SECRET,
  32
);

// -----------------------------------------------------------------------------
// Database safety checks
// -----------------------------------------------------------------------------

// These tests may write only to the local development database.
const parsedDatabaseUrl = new URL(databaseUrl);

const localHosts = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]"
]);

if (
  !localHosts.has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

// Separate connections are required for concurrent webhook requests.
const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const eventRepository = new DrizzleGithubEventRepository(db);

// -----------------------------------------------------------------------------
// Express application
// -----------------------------------------------------------------------------

const app = createApp({
  githubWebhookSecret: webhookSecret,
  eventRepository,

  readinessCheck: async () => {
    await pool.query("SELECT 1");
  }
});

// -----------------------------------------------------------------------------
// Test fixture helpers
// -----------------------------------------------------------------------------

/**
 * GitHub resource IDs in these fixtures must satisfy the normalizer's
 * maximum 30-character string ID constraint.
 */
function newGithubResourceId(): string {
  return randomUUID()
    .replaceAll("-", "")
    .slice(0, 20);
}

const repositoryId = String(
  1_500_000_000 + Math.floor(Math.random() * 100_000_000)
);

const repository = {
  id: repositoryId,
  full_name: "commitopsy-integration/deployment-events-test"
};

const deploymentId = newGithubResourceId();

const deployment = {
  id: deploymentId,
  sha: "a".repeat(40),
  ref: "main",
  task: "deploy",
  environment: "production",
  description: "Commitopsy deployment integration test",
  created_at: "2026-12-19T10:00:00.000Z",
  updated_at: "2026-12-19T10:00:00.000Z",
  production_environment: true,
  transient_environment: false
};

const createdDeliveryIds = new Set<string>();

let databaseReady = false;

// -----------------------------------------------------------------------------
// Signed webhook helper
// -----------------------------------------------------------------------------

async function sendSignedWebhook(
  eventName: string,
  payload: unknown,
  deliveryId: string = randomUUID()
) {
  createdDeliveryIds.add(deliveryId);

  const rawBody = JSON.stringify(payload);

  // Sign the exact JSON bytes that will be sent to Express.
  const signature = `sha256=${createHmac(
    "sha256",
    webhookSecret
  )
    .update(Buffer.from(rawBody, "utf8"))
    .digest("hex")}`;

  const response = await request(app)
    .post("/api/webhooks/github")
    .set("content-type", "application/json")
    .set("x-github-event", eventName)
    .set("x-github-delivery", deliveryId)
    .set("x-hub-signature-256", signature)
    .send(rawBody);

  return {
    deliveryId,
    response
  };
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("GitHub deployment events PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query(
      "SELECT 1 FROM github_events LIMIT 0"
    );

    // Verify deployment-specific columns exist after migration 0003.
    await pool.query(`
      SELECT
        source_event_id,
        deployment_id,
        deployment_environment,
        deployment_state
      FROM github_events
      LIMIT 0
    `);

    databaseReady = true;
  });

  afterAll(async () => {
    try {
      if (
        databaseReady &&
        createdDeliveryIds.size > 0
      ) {
        await db
          .delete(githubEvents)
          .where(
            inArray(
              githubEvents.deliveryId,
              [...createdDeliveryIds]
            )
          );
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Deployment creation persistence
  // ---------------------------------------------------------------------------

  it("persists a signed deployment creation event", async () => {
    const { deliveryId, response } =
      await sendSignedWebhook(
        "deployment",
        {
          action: "created",
          repository,
          deployment,
          sender: {
            login: "commitopsy-test"
          }
        }
      );

    expect(response.status).toBe(202);

    expect(response.body).toMatchObject({
      received: true,
      duplicate: false,
      eventName: "deployment",
      deliveryId
    });

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(githubEvents.deliveryId, deliveryId)
      );

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      deliveryId,
      eventName: "deployment",
      repositoryId,
      repositoryFullName: repository.full_name,
      sourceEventId: deploymentId,
      deploymentId,
      deploymentEnvironment: "production",
      deploymentState: null,
      commitSha: "a".repeat(40)
    });

    expect(rows[0]?.occurredAt).toEqual(
      new Date("2026-12-19T10:00:00.000Z")
    );
  });

  // ---------------------------------------------------------------------------
  // Deployment status lifecycle
  // ---------------------------------------------------------------------------

  it("persists separate status transitions for the same deployment", async () => {
    const statuses = [
      {
        id: newGithubResourceId(),
        state: "queued",
        created_at: "2026-12-19T10:01:00.000Z"
      },
      {
        id: newGithubResourceId(),
        state: "in_progress",
        created_at: "2026-12-19T10:02:00.000Z"
      },
      {
        id: newGithubResourceId(),
        state: "success",
        created_at: "2026-12-19T10:03:00.000Z"
      }
    ];

    for (const status of statuses) {
      const { response } = await sendSignedWebhook(
        "deployment_status",
        {
          action: "created",
          repository,
          deployment,
          deployment_status: status
        }
      );

      expect(response.status).toBe(202);

      expect(response.body).toMatchObject({
        received: true,
        duplicate: false,
        eventName: "deployment_status"
      });
    }

    const rows = await db
  .select()
  .from(githubEvents)
  .where(
    and(
      eq(
        githubEvents.deploymentId,
        deploymentId
      ),
      eq(
        githubEvents.eventName,
        "deployment_status"
      )
    )
  )
  .orderBy(
    asc(githubEvents.occurredAt),
    asc(githubEvents.id)
  );

    // All three individual status transitions must be preserved.
    expect(rows).toHaveLength(3);

    expect(
      rows.map((row) => row.deploymentState)
    ).toEqual([
      "queued",
      "in_progress",
      "success"
    ]);

    expect(
      rows.map((row) => row.sourceEventId)
    ).toEqual(
      statuses.map((status) => status.id)
    );

    expect(
      rows.every(
        (row) =>
          row.eventName === "deployment_status" &&
          row.deploymentId === deploymentId &&
          row.deploymentEnvironment === "production"
      )
    ).toBe(true);
  });

  // ---------------------------------------------------------------------------
  // Delivery-level idempotency
  // ---------------------------------------------------------------------------

  it("acknowledges a replayed deployment webhook without inserting a duplicate", async () => {
    const deliveryId = randomUUID();

    const replayDeploymentId = newGithubResourceId();

    const payload = {
      action: "created",
      repository,
      deployment: {
        ...deployment,
        id: replayDeploymentId
      }
    };

    const first = await sendSignedWebhook(
      "deployment",
      payload,
      deliveryId
    );

    expect(first.response.status).toBe(202);

    expect(first.response.body).toMatchObject({
      received: true,
      duplicate: false,
      eventName: "deployment",
      deliveryId
    });

    const replay = await sendSignedWebhook(
      "deployment",
      payload,
      deliveryId
    );

    expect(replay.response.status).toBe(202);

    expect(replay.response.body).toMatchObject({
      received: true,
      duplicate: true,
      deliveryId
    });

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(githubEvents.deliveryId, deliveryId)
      );

    expect(rows).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Source-event-level idempotency
  // ---------------------------------------------------------------------------

  it("deduplicates the same deployment status delivered with different delivery IDs", async () => {
    const statusId = newGithubResourceId();

    const payload = {
      action: "created",
      repository,
      deployment,
      deployment_status: {
        id: statusId,
        state: "success",
        description: "Deployment completed",
        created_at: "2026-12-19T10:05:00.000Z"
      }
    };

    // First delivery persists the underlying status resource.
    const first = await sendSignedWebhook(
      "deployment_status",
      payload
    );

    expect(first.response.status).toBe(202);

    expect(first.response.body.duplicate).toBe(false);

    // A different delivery ID must not create the same source event again.
    const second = await sendSignedWebhook(
      "deployment_status",
      payload
    );

    expect(second.deliveryId).not.toBe(first.deliveryId);

    expect(second.response.status).toBe(202);

    expect(second.response.body).toMatchObject({
      received: true,
      duplicate: true,
      eventName: "deployment_status"
    });

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        and(
          eq(
            githubEvents.repositoryId,
            repositoryId
          ),
          eq(
            githubEvents.eventName,
            "deployment_status"
          ),
          eq(
            githubEvents.sourceEventId,
            statusId
          )
        )
      );

    // The underlying GitHub status is persisted exactly once.
    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      sourceEventId: statusId,
      deploymentState: "success",
      deploymentEnvironment: "production"
    });

    // The original delivery remains the persisted representation.
    expect(rows[0]?.deliveryId).toBe(first.deliveryId);
  });
});
