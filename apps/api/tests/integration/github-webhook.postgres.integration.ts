
import "dotenv/config";

import {
  createHmac,
  randomUUID
} from "node:crypto";

import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from "vitest";

import request from "supertest";

import { Pool } from "pg";

import { drizzle } from "drizzle-orm/node-postgres";

import {
  eq,
  inArray
} from "drizzle-orm";

import * as schema from "../../src/db/schema.js";

import { createApp } from "../../src/app.js";

import {
  DrizzleGithubEventRepository,
  type GithubEventRepository,
  type NewGithubEvent
} from "../../src/db/event-repository.js";

import {
  githubAppInstallations,
  githubAppRepositories,
  githubEvents,
  workspaces
} from "../../src/db/schema.js";

// -----------------------------------------------------------------------------
// Database safety
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

const webhookSecret = process.env.GITHUB_WEBHOOK_SECRET;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL is required for PostgreSQL integration tests"
  );
}

if (!webhookSecret || webhookSecret.length < 32) {
  throw new Error(
    "A valid local GITHUB_WEBHOOK_SECRET is required"
  );
}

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

// -----------------------------------------------------------------------------
// Database setup
// -----------------------------------------------------------------------------

const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const repository = new DrizzleGithubEventRepository(db);

// -----------------------------------------------------------------------------
// Applications
// -----------------------------------------------------------------------------

// Existing generic webhook mode.

const app = createApp({
  githubWebhookSecret: webhookSecret,
  eventRepository: repository,

  readinessCheck: async () => {
    await pool.query("SELECT 1");
  }
});

// GitHub App mode.
// Installation and repository authorization are mandatory here.

const githubAppWebhookApp = createApp({
  githubWebhookSecret: webhookSecret,
  eventRepository: repository,
  githubWebhookInstallationAuthorization: true,

  readinessCheck: async () => {
    await pool.query("SELECT 1");
  }
});

// -----------------------------------------------------------------------------
// Test identities and cleanup tracking
// -----------------------------------------------------------------------------

const deliveryId = randomUUID();

const concurrentDeliveryId = randomUUID();

const retryDeliveryId = randomUUID();

const createdDeliveryIds: string[] = [
  deliveryId,
  concurrentDeliveryId,
  retryDeliveryId
];

const createdWorkspaceIds: string[] = [];

const createdInstallationRecordIds: string[] = [];

let githubIdCounter = 0;

let databaseReady = false;

function nextGithubId(): string {
  githubIdCounter += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdCounter)
  ).toString();
}

// -----------------------------------------------------------------------------
// Installation fixtures
// -----------------------------------------------------------------------------

interface TestInstallation {
  workspaceId: string;
  installationRecordId: string;
  githubInstallationId: string;
}

type TestInstallationStatus =
  | "active"
  | "suspended"
  | "removed";

/**
 * Creates a real PostgreSQL workspace and GitHub App installation.
 *
 * repositorySyncGeneration = 1 represents a successfully synchronized
 * initial catalogue generation.
 */
async function createInstallation(
  status: TestInstallationStatus = "active"
): Promise<TestInstallation> {
  const workspaceId = randomUUID();

  const githubInstallationId = nextGithubId();

  const now = new Date();

  await db.insert(workspaces).values({
    id: workspaceId,

    name: `Webhook Integration ${workspaceId}`,

    personalOwnerUserId: null
  });

  createdWorkspaceIds.push(workspaceId);

  const [installation] = await db
    .insert(githubAppInstallations)
    .values({
      workspaceId,

      installationId: githubInstallationId,

      accountId: nextGithubId(),

      accountLogin: "commitopsy-webhook-test-org",

      accountType: "Organization",

      repositorySelection: "selected",

      permissions: {
        contents: "read",
        metadata: "read"
      },

      events: ["push"],

      status,

      suspendedAt:
        status === "suspended" ? now : null,

      removedAt:
        status === "removed" ? now : null,

      githubCreatedAt: now,

      repositorySyncGeneration: 1,

      repositoriesSyncedAt: now,

      updatedAt: now
    })
    .returning({
      id: githubAppInstallations.id
    });

  if (!installation) {
    throw new Error(
      "Failed to create GitHub App webhook integration installation"
    );
  }

  createdInstallationRecordIds.push(
    installation.id
  );

  return {
    workspaceId,
    installationRecordId: installation.id,
    githubInstallationId
  };
}

// -----------------------------------------------------------------------------
// Synchronized repository fixtures
// -----------------------------------------------------------------------------

interface TestRepository {
  repositoryId: string;
  fullName: string;
}

interface TestRepositoryOptions {
  disabled?: boolean;
  removedAt?: Date | null;
}

/**
 * Inserts a repository into the synchronized GitHub App catalogue.
 *
 * The repository belongs to exactly one internal installation record.
 * Generation 1 represents its last successful synchronization.
 */
async function createSyncedRepository(
  installation: TestInstallation,
  options: TestRepositoryOptions = {}
): Promise<TestRepository> {
  const repositoryId = nextGithubId();

  const name = `repository-${repositoryId}`;

  const fullName = `commitopsy/${name}`;

  const now = new Date();

  await db.insert(githubAppRepositories).values({
    installationRecordId:
      installation.installationRecordId,

    repositoryId,

    name,

    fullName,

    ownerId: nextGithubId(),

    ownerLogin: "commitopsy",

    visibility: "private",

    isPrivate: true,

    htmlUrl: `https://github.com/${fullName}`,

    defaultBranch: "main",

    archived: false,

    disabled: options.disabled ?? false,

    githubCreatedAt: now,

    githubUpdatedAt: now,

    lastSeenSyncGeneration: 1,

    removedAt: options.removedAt ?? null
  });

  return {
    repositoryId,
    fullName
  };
}

// -----------------------------------------------------------------------------
// GitHub push payload
// -----------------------------------------------------------------------------

function makeGitHubAppPushPayload(
  installation: TestInstallation,
  repositoryFixture: TestRepository
) {
  const numericInstallationId = Number(
    installation.githubInstallationId
  );

  const numericRepositoryId = Number(
    repositoryFixture.repositoryId
  );

  if (
    !Number.isSafeInteger(numericInstallationId) ||
    !Number.isSafeInteger(numericRepositoryId)
  ) {
    throw new Error(
      "GitHub integration fixture IDs must be safe JavaScript integers"
    );
  }

  return {
    installation: {
      id: numericInstallationId
    },

    ref: "refs/heads/main",

    before: "a".repeat(40),

    after: "b".repeat(40),

    repository: {
      id: numericRepositoryId,
      full_name: repositoryFixture.fullName
    },

    sender: {
      login: "commitopsy-webhook-test"
    },

    head_commit: {
      timestamp: "2026-10-15T10:00:00.000Z"
    },

    commits: [
      {
        added: [],
        removed: [],
        modified: [
          ".github/workflows/deploy.yml"
        ]
      }
    ]
  };
}

// -----------------------------------------------------------------------------
// Signing and HTTP helpers
// -----------------------------------------------------------------------------

function signRawBody(rawBody: string): string {
  return `sha256=${createHmac(
    "sha256",
    webhookSecret!
  )
    .update(Buffer.from(rawBody))
    .digest("hex")}`;
}

/**
 * Legacy generic webhook helper.
 */
function sendSignedWebhook(
  requestDeliveryId: string = deliveryId,
  targetApp: ReturnType<typeof createApp> = app
) {
  const rawBody = JSON.stringify({
    ref: "refs/heads/main",

    before: "a".repeat(40),

    after: "b".repeat(40),

    repository: {
      id: 987654321,
      full_name: "commitopsy-integration/idempotency-test"
    },

    sender: {
      login: "commitopsy-integration-test"
    },

    head_commit: {
      timestamp: "2026-10-15T10:00:00.000Z"
    },

    commits: [
      {
        added: [],
        removed: [],
        modified: [
          ".github/workflows/deploy.yml"
        ]
      }
    ]
  });

  return request(targetApp)
    .post("/api/webhooks/github")
    .set("content-type", "application/json")
    .set("x-github-event", "push")
    .set("x-github-delivery", requestDeliveryId)
    .set("x-hub-signature-256", signRawBody(rawBody))
    .send(rawBody);
}

/**
 * GitHub App webhook helper.
 */
async function sendGitHubAppWebhook(
  payload: unknown,
  requestDeliveryId: string = randomUUID()
) {
  createdDeliveryIds.push(requestDeliveryId);

  const rawBody = JSON.stringify(payload);

  return request(githubAppWebhookApp)
    .post("/api/webhooks/github")
    .set("content-type", "application/json")
    .set("x-github-event", "push")
    .set("x-github-delivery", requestDeliveryId)
    .set("x-hub-signature-256", signRawBody(rawBody))
    .send(rawBody);
}

/**
 * Confirms a delivery did not create an event row.
 */
async function expectNoPersistedEvent(
  requestDeliveryId: string
) {
  const rows = await db
    .select({
      id: githubEvents.id
    })
    .from(githubEvents)
    .where(
      eq(
        githubEvents.deliveryId,
        requestDeliveryId
      )
    );

  expect(rows).toHaveLength(0);
}

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("GitHub webhook PostgreSQL integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1");

    await pool.query(
      "SELECT 1 FROM github_events LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_installations LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_repositories LIMIT 0"
    );

    databaseReady = true;
  });

  afterAll(async () => {
    try {
      if (databaseReady) {
        // Events reference installations with ON DELETE RESTRICT.
        // Delete events before their installation records.

        if (createdDeliveryIds.length > 0) {
          await db
            .delete(githubEvents)
            .where(
              inArray(
                githubEvents.deliveryId,
                createdDeliveryIds
              )
            );
        }

        if (createdInstallationRecordIds.length > 0) {
          // Repository records also restrict installation deletion.

          await db
            .delete(githubAppRepositories)
            .where(
              inArray(
                githubAppRepositories.installationRecordId,
                createdInstallationRecordIds
              )
            );

          await db
            .delete(githubAppInstallations)
            .where(
              inArray(
                githubAppInstallations.id,
                createdInstallationRecordIds
              )
            );
        }

        if (createdWorkspaceIds.length > 0) {
          await db
            .delete(workspaces)
            .where(
              inArray(
                workspaces.id,
                createdWorkspaceIds
              )
            );
        }
      }
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Existing generic webhook behavior
  // ---------------------------------------------------------------------------

  it("persists a signed event once, even when the delivery is replayed", async () => {
    const firstResponse = await sendSignedWebhook();

    expect(firstResponse.status).toBe(202);

    expect(firstResponse.body).toMatchObject({
      received: true,
      duplicate: false,
      deliveryId
    });

    const firstRows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(githubEvents.deliveryId, deliveryId)
      );

    expect(firstRows).toHaveLength(1);

    expect(firstRows[0]).toMatchObject({
      deliveryId,
      eventName: "push",
      repositoryId: "987654321",
      repositoryFullName:
        "commitopsy-integration/idempotency-test"
    });

    expect(
      firstRows[0]?.summary.workflowFilesChanged
    ).toEqual([
      ".github/workflows/deploy.yml"
    ]);

    const secondResponse = await sendSignedWebhook();

    expect(secondResponse.status).toBe(202);

    expect(secondResponse.body).toMatchObject({
      received: true,
      duplicate: true,
      deliveryId
    });

    const finalRows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(githubEvents.deliveryId, deliveryId)
      );

    expect(finalRows).toHaveLength(1);

    expect(finalRows[0]?.id).toBe(
      firstRows[0]?.id
    );
  });

  it("persists concurrent duplicate deliveries exactly once", async () => {
    const requestCount = 10;

    const responses = await Promise.all(
      Array.from(
        { length: requestCount },
        () => sendSignedWebhook(concurrentDeliveryId)
      )
    );

    expect(responses).toHaveLength(requestCount);

    expect(
      responses.every(
        (response) => response.status === 202
      )
    ).toBe(true);

    expect(
      responses.every(
        (response) =>
          response.body.received === true &&
          response.body.deliveryId === concurrentDeliveryId
      )
    ).toBe(true);

    expect(
      responses.filter(
        (response) => response.body.duplicate === false
      )
    ).toHaveLength(1);

    expect(
      responses.filter(
        (response) => response.body.duplicate === true
      )
    ).toHaveLength(requestCount - 1);

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.deliveryId,
          concurrentDeliveryId
        )
      );

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      deliveryId: concurrentDeliveryId,
      eventName: "push",
      repositoryId: "987654321",
      repositoryFullName:
        "commitopsy-integration/idempotency-test"
    });
  });

  it("returns a safe error on persistence failure and accepts a retry", async () => {
    let shouldFail = true;

    const failOnceRepository: GithubEventRepository = {
      async saveOnce(
        event: NewGithubEvent
      ): Promise<boolean> {
        if (shouldFail) {
          shouldFail = false;

          throw new Error(
            "simulated database write failure"
          );
        }

        return repository.saveOnce(event);
      },

      async saveOnceFromInstallation(
        event: NewGithubEvent,
        githubInstallationId: string
      ) {
        if (shouldFail) {
          shouldFail = false;

          throw new Error(
            "simulated database write failure"
          );
        }

        return repository.saveOnceFromInstallation(
          event,
          githubInstallationId
        );
      }
    };

    const retryApp = createApp({
      githubWebhookSecret: webhookSecret!,
      eventRepository: failOnceRepository,

      readinessCheck: async () => {
        await pool.query("SELECT 1");
      }
    });

    const failedResponse = await sendSignedWebhook(
      retryDeliveryId,
      retryApp
    );

    expect(failedResponse.status).toBe(500);

    expect(failedResponse.body).toEqual({
      error: "internal_server_error"
    });

    expect(
      JSON.stringify(failedResponse.body)
    ).not.toContain(
      "simulated database write failure"
    );

    const rowsAfterFailure = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.deliveryId,
          retryDeliveryId
        )
      );

    expect(rowsAfterFailure).toHaveLength(0);

    const retryResponse = await sendSignedWebhook(
      retryDeliveryId,
      retryApp
    );

    expect(retryResponse.status).toBe(202);

    expect(retryResponse.body).toMatchObject({
      received: true,
      duplicate: false,
      deliveryId: retryDeliveryId
    });

    const rowsAfterRetry = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.deliveryId,
          retryDeliveryId
        )
      );

    expect(rowsAfterRetry).toHaveLength(1);

    expect(rowsAfterRetry[0]).toMatchObject({
      deliveryId: retryDeliveryId,
      eventName: "push",
      repositoryId: "987654321",
      repositoryFullName:
        "commitopsy-integration/idempotency-test"
    });
  });

  // ---------------------------------------------------------------------------
  // GitHub App installation authorization
  // ---------------------------------------------------------------------------

  it("accepts an active installation's synchronized repository and records its internal provenance", async () => {
    const installation = await createInstallation();

    const repositoryFixture =
      await createSyncedRepository(installation);

    const payload = makeGitHubAppPushPayload(
      installation,
      repositoryFixture
    );

    const requestDeliveryId = randomUUID();

    const response = await sendGitHubAppWebhook(
      payload,
      requestDeliveryId
    );

    expect(response.status).toBe(202);

    expect(response.body).toMatchObject({
      received: true,
      duplicate: false,
      eventName: "push",
      deliveryId: requestDeliveryId
    });

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.deliveryId,
          requestDeliveryId
        )
      );

    expect(rows).toHaveLength(1);

    // Provenance must come from the database installation record.
    expect(rows[0]?.installationRecordId).toBe(
      installation.installationRecordId
    );

    expect(rows[0]).toMatchObject({
      deliveryId: requestDeliveryId,
      eventName: "push",
      repositoryId: repositoryFixture.repositoryId,
      repositoryFullName: repositoryFixture.fullName
    });

    // Replay the same authorized delivery.
    const duplicateResponse = await sendGitHubAppWebhook(
      payload,
      requestDeliveryId
    );

    expect(duplicateResponse.status).toBe(202);

    expect(duplicateResponse.body).toMatchObject({
      received: true,
      duplicate: true,
      deliveryId: requestDeliveryId
    });

    const finalRows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.deliveryId,
          requestDeliveryId
        )
      );

    expect(finalRows).toHaveLength(1);

    expect(finalRows[0]?.installationRecordId).toBe(
      installation.installationRecordId
    );
  });

  it("rejects an unknown installation without persisting an event", async () => {
    const installation = await createInstallation();

    const repositoryFixture =
      await createSyncedRepository(installation);

    const unknownInstallation: TestInstallation = {
      ...installation,
      githubInstallationId: nextGithubId()
    };

    const requestDeliveryId = randomUUID();

    const response = await sendGitHubAppWebhook(
      makeGitHubAppPushPayload(
        unknownInstallation,
        repositoryFixture
      ),
      requestDeliveryId
    );

    expect(response.status).toBe(202);

    expect(response.body).toMatchObject({
      received: true,
      ignored: true,
      reason: "installation_or_repository_not_authorized",
      deliveryId: requestDeliveryId
    });

    await expectNoPersistedEvent(requestDeliveryId);
  });

  it("rejects suspended and removed installations", async () => {
    for (const status of [
      "suspended",
      "removed"
    ] as const) {
      const installation = await createInstallation(status);

      const repositoryFixture =
        await createSyncedRepository(installation);

      const requestDeliveryId = randomUUID();

      const response = await sendGitHubAppWebhook(
        makeGitHubAppPushPayload(
          installation,
          repositoryFixture
        ),
        requestDeliveryId
      );

      expect(response.status).toBe(202);

      expect(response.body).toMatchObject({
        received: true,
        ignored: true,
        reason: "installation_or_repository_not_authorized",
        deliveryId: requestDeliveryId
      });

      await expectNoPersistedEvent(requestDeliveryId);
    }
  });

  // ---------------------------------------------------------------------------
  // Repository ownership authorization
  // ---------------------------------------------------------------------------

  it("rejects a repository belonging to a different installation", async () => {
    const firstInstallation = await createInstallation();

    const secondInstallation = await createInstallation();

    // Both workspaces have separate installation identities.
    await createSyncedRepository(firstInstallation);

    const secondRepository =
      await createSyncedRepository(secondInstallation);

    // Installation A cannot submit evidence for repository B.
    const requestDeliveryId = randomUUID();

    const response = await sendGitHubAppWebhook(
      makeGitHubAppPushPayload(
        firstInstallation,
        secondRepository
      ),
      requestDeliveryId
    );

    expect(response.status).toBe(202);

    expect(response.body).toMatchObject({
      received: true,
      ignored: true,
      reason: "installation_or_repository_not_authorized",
      deliveryId: requestDeliveryId
    });

    await expectNoPersistedEvent(requestDeliveryId);
  });

  it("rejects removed and disabled repositories", async () => {
    const installation = await createInstallation();

    const removedRepository =
      await createSyncedRepository(
        installation,
        {
          removedAt: new Date()
        }
      );

    const disabledRepository =
      await createSyncedRepository(
        installation,
        {
          disabled: true
        }
      );

    const removedDeliveryId = randomUUID();

    const removedResponse = await sendGitHubAppWebhook(
      makeGitHubAppPushPayload(
        installation,
        removedRepository
      ),
      removedDeliveryId
    );

    expect(removedResponse.status).toBe(202);

    expect(removedResponse.body).toMatchObject({
      received: true,
      ignored: true,
      reason: "installation_or_repository_not_authorized",
      deliveryId: removedDeliveryId
    });

    await expectNoPersistedEvent(removedDeliveryId);

    const disabledDeliveryId = randomUUID();

    const disabledResponse = await sendGitHubAppWebhook(
      makeGitHubAppPushPayload(
        installation,
        disabledRepository
      ),
      disabledDeliveryId
    );

    expect(disabledResponse.status).toBe(202);

    expect(disabledResponse.body).toMatchObject({
      received: true,
      ignored: true,
      reason: "installation_or_repository_not_authorized",
      deliveryId: disabledDeliveryId
    });

    await expectNoPersistedEvent(disabledDeliveryId);
  });

  it("rejects GitHub App webhook payloads without an installation identity", async () => {
    const installation = await createInstallation();

    const repositoryFixture =
      await createSyncedRepository(installation);

    const payload = makeGitHubAppPushPayload(
      installation,
      repositoryFixture
    );

    // Remove the installation object to simulate a malformed
    // GitHub App webhook payload.
    Reflect.deleteProperty(payload, "installation");

    const requestDeliveryId = randomUUID();

    const response = await sendGitHubAppWebhook(
      payload,
      requestDeliveryId
    );

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "invalid_event_payload"
    });

    await expectNoPersistedEvent(requestDeliveryId);
  });

  // ---------------------------------------------------------------------------
  // Underlying source-event idempotency
  // ---------------------------------------------------------------------------

  it("persists an authorized source event only once when delivery IDs differ", async () => {
    const installation = await createInstallation();

    const repositoryFixture =
      await createSyncedRepository(installation);

    const sourceEventId = `deployment-${randomUUID()}`;

    const firstDeliveryId = randomUUID();

    const secondDeliveryId = randomUUID();

    createdDeliveryIds.push(
      firstDeliveryId,
      secondDeliveryId
    );

    const event: NewGithubEvent = {
      deliveryId: firstDeliveryId,

      eventName: "deployment",

      action: "created",

      repositoryId: repositoryFixture.repositoryId,

      repositoryFullName: repositoryFixture.fullName,

      occurredAt: new Date(),

      commitSha: null,

      sourceEventId,

      deploymentId: sourceEventId,

      deploymentEnvironment: "production",

      deploymentState: null,

      summary: {
        source: "github-webhook-integration-test"
      }
    };

    const firstResult =
      await repository.saveOnceFromInstallation(
        event,
        installation.githubInstallationId
      );

    expect(firstResult).toEqual({
      status: "inserted"
    });

    // Same underlying resource, different delivery ID.
    const secondResult =
      await repository.saveOnceFromInstallation(
        {
          ...event,
          deliveryId: secondDeliveryId
        },
        installation.githubInstallationId
      );

    expect(secondResult).toEqual({
      status: "duplicate"
    });

    const rows = await db
      .select()
      .from(githubEvents)
      .where(
        eq(
          githubEvents.repositoryId,
          repositoryFixture.repositoryId
        )
      );

    expect(rows).toHaveLength(1);

    expect(rows[0]?.sourceEventId).toBe(
      sourceEventId
    );

    expect(rows[0]?.installationRecordId).toBe(
      installation.installationRecordId
    );
  });
});
