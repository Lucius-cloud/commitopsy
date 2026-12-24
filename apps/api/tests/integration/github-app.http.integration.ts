
import "dotenv/config";

import {
  createHmac,
  generateKeyPairSync,
  randomUUID
} from "node:crypto";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest";

import express from "express";
import request from "supertest";

import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";

import {
  eq,
  inArray
} from "drizzle-orm";

import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../../src/db/schema.js";

import {
  account,
  githubAppConnectionStates,
  githubAppInstallations,
  githubAppRepositories,
  user,
  workspaceMembers,
  workspaces,
  type WorkspaceRole
} from "../../src/db/schema.js";

import {
  DrizzleGithubAppConnectionStateRepository
} from "../../src/db/github-app-connection-state-repository.js";

import {
  DrizzleGithubAppInstallationRepository
} from "../../src/db/github-app-installation-repository.js";

import {
  DrizzleGithubAppRepositorySyncRepository
} from "../../src/db/github-app-repository-sync-repository.js";

import {
  GithubAppInstallationClient
} from "../../src/github/github-app-installation-client.js";

import {
  GithubAppRepositorySyncService
} from "../../src/github/github-app-repository-sync-service.js";

import {
  DrizzleGithubEventRepository
} from "../../src/db/event-repository.js";

import {
  createGithubWebhookRouter
} from "../../src/webhooks/github-router.js";

import type {
  GithubAppInstallation,
  GithubAppUserTokenClient
} from "../../src/github/github-app-client.js";

import type {
  GithubAppRepository
} from "../../src/github/github-app-installation-client.js";

import {
  createGithubAppRouter
} from "../../src/routes/github-app.js";

// -----------------------------------------------------------------------------
// Database safety
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const parsedDatabaseUrl = new URL(databaseUrl);

if (
  !new Set(["localhost", "127.0.0.1", "[::1]"])
    .has(parsedDatabaseUrl.hostname) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "GitHub App HTTP integration tests may only use the local commitopsy_dev database"
  );
}

// -----------------------------------------------------------------------------
// Database and Better Auth setup
// -----------------------------------------------------------------------------

const pool = new Pool({
  connectionString: databaseUrl,
  max: 10,
  connectionTimeoutMillis: 5_000
});

const db = drizzle(pool, { schema });

const testAuth = betterAuth({
  appName: "Commitopsy GitHub App HTTP Integration Tests",
  baseURL: "http://localhost:4000",
  secret: "commitopsy-github-app-http-test-secret-32chars",

  database: drizzleAdapter(db, {
    provider: "pg"
  }),

  plugins: [
    testUtils()
  ]
});

type TestHelpers = Awaited<typeof testAuth.$context>["test"];

let testHelpers: TestHelpers;

// -----------------------------------------------------------------------------
// Repositories
// -----------------------------------------------------------------------------

const stateRepository =
  new DrizzleGithubAppConnectionStateRepository(db);

const installationRepository =
  new DrizzleGithubAppInstallationRepository(db);

const repositorySyncRepository =
  new DrizzleGithubAppRepositorySyncRepository(db);

// -----------------------------------------------------------------------------
// GitHub user OAuth mock
// -----------------------------------------------------------------------------

// Only the external user OAuth API is mocked.
// Connection state and installation ownership use real PostgreSQL.

const githubClient: GithubAppUserTokenClient = {
  exchangeCodeForUserToken: vi.fn(),
  getAuthenticatedUser: vi.fn(),
  listAccessibleInstallations: vi.fn()
};

// -----------------------------------------------------------------------------
// GitHub installation API test client
// -----------------------------------------------------------------------------

// Use a real generated RSA key for the installation client.
// All external GitHub HTTP requests are intercepted by this fetch function.

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048
});

const privateKeyPem = privateKey
  .export({
    type: "pkcs8",
    format: "pem"
  })
  .toString();

let repositorySnapshot: GithubAppRepository[] = [];

let repositoryApiFailure = false;

let installationRemoved = false;

let installationSuspendedAt: string | null = null;

let workflowSnapshot: Array<{
  id: number;
  name: string;
  path: string;
  state: string;
  html_url: string;
}> = [];

let workflowApiFailure = false;

function jsonResponse(
  payload: unknown,
  status = 200
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json"
    }
  });
}

function toGithubApiRepository(
  repository: GithubAppRepository
) {
  return {
    id: repository.id,
    name: repository.name,
    full_name: repository.fullName,

    owner: {
      id: repository.ownerId,
      login: repository.ownerLogin
    },

    private: repository.isPrivate,
    html_url: repository.htmlUrl,
    default_branch: repository.defaultBranch,
    archived: repository.archived,
    disabled: repository.disabled,
    visibility: repository.visibility,

    created_at: repository.githubCreatedAt,
    updated_at: repository.githubUpdatedAt
  };
}

const installationApiFetch: typeof fetch = async (
  input,
  init
) => {
  const url = new URL(String(input));

  // ---------------------------------------------------------------------------
  // App JWT -> installation access token
  // ---------------------------------------------------------------------------

  if (
    init?.method === "POST" &&
    /^\/app\/installations\/[1-9]\d{0,29}\/access_tokens$/.test(
      url.pathname
    )
  ) {
    return jsonResponse({
      token: "temporary-installation-access-token",
      expires_at: new Date(
        Date.now() + 60 * 60 * 1000
      ).toISOString()
    });
  }

  // ---------------------------------------------------------------------------
  // Installation state
  // ---------------------------------------------------------------------------

  const stateRequest =
    /^\/app\/installations\/([1-9]\d{0,29})$/.exec(url.pathname);

  if (init?.method === "GET" && stateRequest) {
    return installationRemoved
      ? jsonResponse({ message: "Not Found" }, 404)
      : jsonResponse({
          id: stateRequest[1],
          repository_selection: "all",
          suspended_at: installationSuspendedAt
        });
  }

  // ---------------------------------------------------------------------------
  // Installation repository listing
  // ---------------------------------------------------------------------------

  if (
    init?.method === "GET" &&
    url.pathname === "/installation/repositories"
  ) {
    if (repositoryApiFailure) {
      return jsonResponse({
        message: "simulated GitHub repository API failure"
      }, 500);
    }

    return jsonResponse({
      total_count: repositorySnapshot.length,

      repositories: repositorySnapshot.map(
        toGithubApiRepository
      )
    });
  }

  // ---------------------------------------------------------------------------
  // Repository workflow listing
  // ---------------------------------------------------------------------------

  if (
    init?.method === "GET" &&
    /^\/repos\/[^/]+\/[^/]+\/actions\/workflows$/.test(
      url.pathname
    )
  ) {
    if (workflowApiFailure) {
      return jsonResponse({
        message: "simulated GitHub workflow API failure"
      }, 500);
    }

    return jsonResponse({
      total_count: workflowSnapshot.length,
      workflows: workflowSnapshot
    });
  }

  return jsonResponse({
    message: "unexpected test GitHub API request"
  }, 404);
};

const installationClient =
  new GithubAppInstallationClient(
    {
      clientId: "Iv1.commitopsy-test",
      privateKey: privateKeyPem
    },
    installationApiFetch
  );

// -----------------------------------------------------------------------------
// Repository synchronization service
// -----------------------------------------------------------------------------

const repositorySyncService =
  new GithubAppRepositorySyncService(
    installationClient,
    repositorySyncRepository
  );

// -----------------------------------------------------------------------------
// HTTP application
// -----------------------------------------------------------------------------

const callbackUrl =
  "http://localhost:4000/api/github-app/oauth/callback";

const app = express();

app.use(express.json({ limit: "100kb" }));

app.use(
  "/api",
  createGithubAppRouter({
    auth: testAuth as unknown as typeof import("../../src/auth.js").auth,
    slug: "commitopsy",
    clientId: "Iv1.commitopsy-test",
    callbackUrl,
    stateRepository,
    installationRepository,
    githubClient,
    repositorySyncService
  })
);

// The webhook router reads the raw body, so it has an application of its own.
const webhookSecret =
  "integration-test-secret-with-32-characters";

const webhookApp = express();

webhookApp.use(
  createGithubWebhookRouter({
    secret: webhookSecret,
    events: new DrizzleGithubEventRepository(db),
    requireInstallationAuthorization: true,
    installations: repositorySyncService
  })
);

function sendInstallationEvent(
  action: string,
  installation: Record<string, unknown>,
  secret = webhookSecret
) {
  const body = JSON.stringify({ action, installation });

  return request(webhookApp)
    .post("/github")
    .set("Content-Type", "application/json")
    .set("X-GitHub-Event", "installation")
    .set("X-GitHub-Delivery", randomUUID())
    .set(
      "X-Hub-Signature-256",
      `sha256=${
        createHmac("sha256", secret).update(body).digest("hex")
      }`
    )
    .send(body);
}

// -----------------------------------------------------------------------------
// Test fixtures
// -----------------------------------------------------------------------------

let databaseReady = false;

const createdUserIds: string[] = [];
const createdWorkspaceIds: string[] = [];

let githubIdCounter = 0;

function nextGithubId(): string {
  githubIdCounter += 1;

  return (
    BigInt(Date.now()) * 1000n +
    BigInt(githubIdCounter)
  ).toString();
}

interface TestActor {
  userId: string;
  workspaceId: string;
  githubUserId: string;
  cookie: string;
}

function getCookieHeader(headers: Headers): string {
  const cookie = headers.get("cookie");

  if (!cookie) {
    throw new Error(
      "Better Auth test session did not produce a cookie"
    );
  }

  return cookie;
}

async function createTestSession(
  userId: string
): Promise<string> {
  const result = await testHelpers.login({
    userId
  });

  return getCookieHeader(result.headers);
}

async function createActor(
  role: WorkspaceRole = "owner"
): Promise<TestActor> {
  const createdUser = await testHelpers.saveUser(
    testHelpers.createUser({
      name: "GitHub App HTTP Integration Test",
      email: `${randomUUID()}@example.invalid`,
      emailVerified: true
    })
  );

  const userId = createdUser.id;
  const workspaceId = randomUUID();
  const githubUserId = nextGithubId();

  createdUserIds.push(userId);

  await db.insert(workspaces).values({
    id: workspaceId,
    name: `GitHub App HTTP Integration ${workspaceId}`,
    personalOwnerUserId: null
  });

  createdWorkspaceIds.push(workspaceId);

  await db.insert(workspaceMembers).values({
    workspaceId,
    userId,
    role
  });

  // Simulate the user's existing Better Auth GitHub OAuth identity.
  await db.insert(account).values({
    id: randomUUID(),
    accountId: githubUserId,
    providerId: "github",
    userId,
    createdAt: new Date(),
    updatedAt: new Date()
  });

  const cookie = await createTestSession(userId);

  return {
    userId,
    workspaceId,
    githubUserId,
    cookie
  };
}

// Creates a real authenticated user who is a member of an existing workspace.
async function createWorkspaceMember(
  workspaceId: string,
  role: WorkspaceRole = "member"
): Promise<TestActor> {
  const createdUser = await testHelpers.saveUser(
    testHelpers.createUser({
      name: "GitHub App Workspace Member",
      email: `${randomUUID()}@example.invalid`,
      emailVerified: true
    })
  );

  const userId = createdUser.id;

  createdUserIds.push(userId);

  await db.insert(workspaceMembers).values({
    workspaceId,
    userId,
    role
  });

  return {
    userId,
    workspaceId,
    githubUserId: nextGithubId(),
    cookie: await createTestSession(userId)
  };
}

function makeInstallation(
  options: {
    id?: string;
    accountId?: string;
  } = {}
): GithubAppInstallation {
  return {
    id: options.id ?? nextGithubId(),

    account: {
      id: options.accountId ?? nextGithubId(),
      login: "commitopsy-test-org",
      type: "Organization"
    },

    repositorySelection: "selected",

    permissions: {
      actions: "read",
      contents: "read",
      metadata: "read"
    },

    events: [
      "push",
      "workflow_run",
      "deployment",
      "deployment_status"
    ],

    createdAt: "2026-12-20T12:00:00.000Z",

    suspendedAt: null
  };
}

function makeRepository(
  id: number,
  overrides: Partial<GithubAppRepository> = {}
): GithubAppRepository {
  return {
    id: String(id),

    name: `repository-${id}`,

    fullName: `commitopsy/repository-${id}`,

    ownerId: String(10_000 + id),

    ownerLogin: "commitopsy",

    visibility: "private",

    isPrivate: true,

    htmlUrl:
      `https://github.com/commitopsy/repository-${id}`,

    defaultBranch: "main",

    archived: false,

    disabled: false,

    githubCreatedAt: "2026-12-20T12:00:00.000Z",

    githubUpdatedAt: "2026-12-20T13:00:00.000Z",

    ...overrides
  };
}

function makeWorkflow(
  id: number,
  repositoryFullName: string
) {
  return {
    id,

    name: `Workflow ${id}`,

    path: `.github/workflows/workflow-${id}.yml`,

    state: "active",

    html_url:
      `https://github.com/${repositoryFullName}/actions/workflows/${id}`
  };
}

// -----------------------------------------------------------------------------
// GitHub API mock helpers
// -----------------------------------------------------------------------------

function configureGithubClient(
  installation: GithubAppInstallation,
  githubUserId: string
): void {
  vi.mocked(
    githubClient.exchangeCodeForUserToken
  ).mockResolvedValue("temporary-github-user-token");

  vi.mocked(
    githubClient.getAuthenticatedUser
  ).mockResolvedValue({
    id: githubUserId,
    login: "commitopsy-test-user"
  });

  vi.mocked(
    githubClient.listAccessibleInstallations
  ).mockResolvedValue([
    installation
  ]);
}

// -----------------------------------------------------------------------------
// HTTP helpers
// -----------------------------------------------------------------------------

function connectPath(workspaceId: string): string {
  return `/api/workspaces/${workspaceId}/github-app/connect`;
}

function repositoriesPath(workspaceId: string): string {
  return `/api/workspaces/${workspaceId}/github-app/repositories`;
}

function repositorySyncPath(workspaceId: string): string {
  return `/api/workspaces/${workspaceId}/github-app/repositories/sync`;
}

function repositoryWorkflowsPath(
  workspaceId: string,
  repositoryId: string,
  installationId: string
): string {
  return (
    `/api/workspaces/${workspaceId}` +
    `/github-app/repositories/${repositoryId}` +
    `/workflows?installationId=${encodeURIComponent(installationId)}`
  );
}

async function startConnection(
  actor: TestActor
): Promise<string> {
  const response = await request(app)
    .post(connectPath(actor.workspaceId))
    .set("Cookie", actor.cookie);

  expect(response.status).toBe(200);

  expect(response.body.authorizationUrl).toEqual(
    expect.any(String)
  );

  const authorizationUrl = new URL(
    response.body.authorizationUrl
  );

  expect(authorizationUrl.origin).toBe(
    "https://github.com"
  );

  expect(authorizationUrl.pathname).toBe(
    "/apps/commitopsy/installations/new"
  );

  const state = authorizationUrl.searchParams.get("state");

  if (!state) {
    throw new Error(
      "GitHub App installation URL did not contain state"
    );
  }

  expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);

  return state;
}

async function submitSetupCallback(
  actor: TestActor,
  state: string,
  installationId: string
) {
  return request(app)
    .get("/api/github-app/setup")
    .set("Cookie", actor.cookie)
    .query({
      state,
      installation_id: installationId,
      setup_action: "install"
    });
}

async function submitOAuthCallback(
  actor: TestActor,
  state: string,
  code = "test-github-oauth-code"
) {
  return request(app)
    .get("/api/github-app/oauth/callback")
    .set("Cookie", actor.cookie)
    .query({
      state,
      code
    });
}

function getRedirectUrl(response: {
  headers: Record<string, string | string[] | undefined>;
}): URL {
  const location = response.headers.location;

  if (typeof location !== "string") {
    throw new Error(
      "GitHub App setup callback did not redirect"
    );
  }

  return new URL(location);
}

async function findInstallation(
  installationId: string
) {
  return db
    .select()
    .from(githubAppInstallations)
    .where(
      eq(
        githubAppInstallations.installationId,
        installationId
      )
    )
    .limit(1);
}

/**
 * Runs the complete installation flow through HTTP.
 *
 * The user OAuth API is mocked, while installation authentication,
 * JWT signing, installation token handling and repository persistence
 * use the actual application implementations.
 */
async function connectInstallation(
  actor: TestActor,
  installation: GithubAppInstallation,
  repositories: GithubAppRepository[] = [],
  options: {
    repositoryApiFailure?: boolean;
  } = {}
) {
  const state = await startConnection(actor);

  const setupResponse = await submitSetupCallback(
    actor,
    state,
    installation.id
  );

  expect(setupResponse.status).toBe(302);

  configureGithubClient(
    installation,
    actor.githubUserId
  );

  repositorySnapshot = repositories;

  repositoryApiFailure =
    options.repositoryApiFailure ?? false;

  return submitOAuthCallback(actor, state);
}

// -----------------------------------------------------------------------------
// HTTP integration tests
// -----------------------------------------------------------------------------

describe("GitHub App HTTP integration", () => {
  beforeAll(async () => {
    await pool.query("SELECT 1");

    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query('SELECT 1 FROM "account" LIMIT 0');
    await pool.query("SELECT 1 FROM workspaces LIMIT 0");
    await pool.query("SELECT 1 FROM workspace_members LIMIT 0");

    await pool.query(
      "SELECT 1 FROM github_app_installations LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_connection_states LIMIT 0"
    );

    await pool.query(
      "SELECT 1 FROM github_app_repositories LIMIT 0"
    );

    const context = await testAuth.$context;
    testHelpers = context.test;

    databaseReady = true;
  });

  beforeEach(() => {
    vi.resetAllMocks();

    repositorySnapshot = [];
    repositoryApiFailure = false;
    installationRemoved = false;
    installationSuspendedAt = null;

    workflowSnapshot = [];
    workflowApiFailure = false;
  });

  afterEach(async () => {
    if (!databaseReady) {
      return;
    }

    if (createdWorkspaceIds.length > 0) {
      // Repository rows use ON DELETE RESTRICT on their installation FK.
      // Remove them before deleting the owning installation fixtures.
      const installationRows = await db
        .select({
          id: githubAppInstallations.id
        })
        .from(githubAppInstallations)
        .where(
          inArray(
            githubAppInstallations.workspaceId,
            createdWorkspaceIds
          )
        );

      const installationRecordIds =
        installationRows.map((row) => row.id);

      if (installationRecordIds.length > 0) {
        await db
          .delete(githubAppRepositories)
          .where(
            inArray(
              githubAppRepositories.installationRecordId,
              installationRecordIds
            )
          );
      }

      await db
        .delete(githubAppInstallations)
        .where(
          inArray(
            githubAppInstallations.workspaceId,
            createdWorkspaceIds
          )
        );

      await db
        .delete(githubAppConnectionStates)
        .where(
          inArray(
            githubAppConnectionStates.workspaceId,
            createdWorkspaceIds
          )
        );

      await db
        .delete(workspaceMembers)
        .where(
          inArray(
            workspaceMembers.workspaceId,
            createdWorkspaceIds
          )
        );

      await db
        .delete(workspaces)
        .where(
          inArray(
            workspaces.id,
            createdWorkspaceIds
          )
        );
    }

    for (const userId of createdUserIds) {
      await testHelpers.deleteUser(userId);
    }

    createdWorkspaceIds.length = 0;
    createdUserIds.length = 0;
  });

  afterAll(async () => {
    await pool.end();
  });

  // ---------------------------------------------------------------------------
  // Connection initiation and authorization
  // ---------------------------------------------------------------------------

  it("requires authentication and owner/admin permissions to initiate a connection", async () => {
    const owner = await createActor("owner");
    const admin = await createActor("admin");
    const member = await createActor("member");
    const unrelatedUser = await createActor("owner");

    const unauthenticatedResponse = await request(app)
      .post(connectPath(owner.workspaceId));

    expect(unauthenticatedResponse.status).toBe(401);

    expect(unauthenticatedResponse.body).toEqual({
      error: "unauthorized"
    });

    const memberResponse = await request(app)
      .post(connectPath(member.workspaceId))
      .set("Cookie", member.cookie);

    expect(memberResponse.status).toBe(403);

    expect(memberResponse.body).toEqual({
      error: "insufficient_workspace_permissions"
    });

    const unrelatedResponse = await request(app)
      .post(connectPath(owner.workspaceId))
      .set("Cookie", unrelatedUser.cookie);

    expect(unrelatedResponse.status).toBe(404);

    expect(unrelatedResponse.body).toEqual({
      error: "workspace_not_found"
    });

    const ownerState = await startConnection(owner);
    const adminState = await startConnection(admin);

    expect(ownerState).not.toBe(adminState);
  });

  // ---------------------------------------------------------------------------
  // Setup callback, user binding and PKCE
  // ---------------------------------------------------------------------------

  it("binds the setup callback to its initiating user and completes PKCE authorization and initial repository sync", async () => {
    const owner = await createActor("owner");
    const otherUser = await createActor("owner");

    const installation = makeInstallation();

    const state = await startConnection(owner);

    const wrongUserSetup = await submitSetupCallback(
      otherUser,
      state,
      installation.id
    );

    expect(wrongUserSetup.status).toBe(400);

    expect(wrongUserSetup.body).toEqual({
      error: "invalid_or_expired_connection_state"
    });

    const setupResponse = await submitSetupCallback(
      owner,
      state,
      installation.id
    );

    expect(setupResponse.status).toBe(302);

    const authorizationUrl = getRedirectUrl(
      setupResponse
    );

    expect(authorizationUrl.origin).toBe(
      "https://github.com"
    );

    expect(authorizationUrl.pathname).toBe(
      "/login/oauth/authorize"
    );

    expect(
      authorizationUrl.searchParams.get("client_id")
    ).toBe("Iv1.commitopsy-test");

    expect(
      authorizationUrl.searchParams.get("redirect_uri")
    ).toBe(callbackUrl);

    expect(
      authorizationUrl.searchParams.get("state")
    ).toBe(state);

    expect(
      authorizationUrl.searchParams.get("code_challenge_method")
    ).toBe("S256");

    expect(
      authorizationUrl.searchParams.get("code_challenge")
    ).toMatch(/^[A-Za-z0-9_-]{43}$/);

    expect(
      authorizationUrl.searchParams.get("allow_signup")
    ).toBe("false");

    configureGithubClient(
      installation,
      owner.githubUserId
    );

    const wrongUserCallback = await submitOAuthCallback(
      otherUser,
      state
    );

    expect(wrongUserCallback.status).toBe(400);

    expect(wrongUserCallback.body).toEqual({
      error: "invalid_or_expired_connection_state"
    });

    repositorySnapshot = [
      makeRepository(1001),
      makeRepository(1002)
    ];

    const callbackResponse = await submitOAuthCallback(
      owner,
      state
    );

    expect(callbackResponse.status).toBe(200);

    expect(callbackResponse.body).toEqual({
      connected: true,
      status: "connected",
      installationId: installation.id,
      accountLogin: installation.account.login,
      repositorySync: {
        status: "synced",
        repositoryCount: 2
      }
    });

    expect(
      githubClient.exchangeCodeForUserToken
    ).toHaveBeenCalledWith(
      "test-github-oauth-code",
      expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)
    );

    expect(
      githubClient.getAuthenticatedUser
    ).toHaveBeenCalledWith(
      "temporary-github-user-token"
    );

    expect(
      githubClient.listAccessibleInstallations
    ).toHaveBeenCalledWith(
      "temporary-github-user-token"
    );

    const rows = await findInstallation(installation.id);

    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      workspaceId: owner.workspaceId,
      installationId: installation.id,
      accountId: installation.account.id,
      status: "active",
      linkedByUserId: owner.userId,
      repositorySyncGeneration: 1
    });

    expect(rows[0]?.repositoriesSyncedAt).toBeInstanceOf(Date);

    const syncedRepositories = await db
      .select()
      .from(githubAppRepositories)
      .where(
        eq(
          githubAppRepositories.installationRecordId,
          rows[0]!.id
        )
      );

    expect(syncedRepositories).toHaveLength(2);

    // The callback state is single-use.
    const replayResponse = await submitOAuthCallback(
      owner,
      state
    );

    expect(replayResponse.status).toBe(400);

    expect(replayResponse.body).toEqual({
      error: "invalid_or_expired_connection_state"
    });
  });

  // ---------------------------------------------------------------------------
  // Installation ID verification
  // ---------------------------------------------------------------------------

  it("rejects a forged installation ID absent from the authenticated user's accessible installations", async () => {
    const owner = await createActor();

    const accessibleInstallation = makeInstallation();
    const forgedInstallationId = nextGithubId();

    expect(forgedInstallationId).not.toBe(
      accessibleInstallation.id
    );

    const state = await startConnection(owner);

    const setupResponse = await submitSetupCallback(
      owner,
      state,
      forgedInstallationId
    );

    expect(setupResponse.status).toBe(302);

    configureGithubClient(
      accessibleInstallation,
      owner.githubUserId
    );

    const callbackResponse = await submitOAuthCallback(
      owner,
      state
    );

    expect(callbackResponse.status).toBe(403);

    expect(callbackResponse.body).toEqual({
      error: "installation_not_accessible"
    });

    expect(
      await findInstallation(forgedInstallationId)
    ).toHaveLength(0);

    expect(
      await findInstallation(accessibleInstallation.id)
    ).toHaveLength(0);

    const replayResponse = await submitOAuthCallback(
      owner,
      state
    );

    expect(replayResponse.status).toBe(400);
  });

  // ---------------------------------------------------------------------------
  // GitHub identity verification
  // ---------------------------------------------------------------------------

  it("rejects a GitHub identity that does not match the existing Better Auth GitHub account", async () => {
    const owner = await createActor();

    const installation = makeInstallation();

    const state = await startConnection(owner);

    const setupResponse = await submitSetupCallback(
      owner,
      state,
      installation.id
    );

    expect(setupResponse.status).toBe(302);

    configureGithubClient(
      installation,
      nextGithubId()
    );

    const callbackResponse = await submitOAuthCallback(
      owner,
      state
    );

    expect(callbackResponse.status).toBe(403);

    expect(callbackResponse.body).toEqual({
      error: "github_identity_mismatch"
    });

    expect(
      await findInstallation(installation.id)
    ).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Initial synchronization failure and retry
  // ---------------------------------------------------------------------------

  it("keeps a verified installation connected when initial repository synchronization fails and allows a retry", async () => {
    const owner = await createActor();

    const installation = makeInstallation();

    const callbackResponse = await connectInstallation(
      owner,
      installation,
      [],
      {
        repositoryApiFailure: true
      }
    );

    // Installation ownership succeeded even though the repository API failed.
    expect(callbackResponse.status).toBe(200);

    expect(callbackResponse.body).toMatchObject({
      connected: true,
      status: "connected",
      installationId: installation.id,
      repositorySync: {
        status: "pending"
      }
    });

    const installationRows = await findInstallation(
      installation.id
    );

    expect(installationRows).toHaveLength(1);

    const installationRecord = installationRows[0];

    expect(installationRecord?.status).toBe("active");

    expect(
      installationRecord?.repositorySyncGeneration
    ).toBe(1);

    expect(
      installationRecord?.repositoriesSyncedAt
    ).toBeNull();

    expect(
      await db
        .select()
        .from(githubAppRepositories)
        .where(
          eq(
            githubAppRepositories.installationRecordId,
            installationRecord!.id
          )
        )
    ).toHaveLength(0);

    // Retry with a successful GitHub repository response.
    repositoryApiFailure = false;

    repositorySnapshot = [
      makeRepository(2001),
      makeRepository(2002)
    ];

    const retryResponse = await request(app)
      .post(repositorySyncPath(owner.workspaceId))
      .set("Cookie", owner.cookie)
      .send({
        installationId: installation.id
      });

    expect(retryResponse.status).toBe(200);

    expect(retryResponse.body).toEqual({
      status: "synced",
      generation: 2,
      repositoryCount: 2
    });

    const afterRetry = await findInstallation(
      installation.id
    );

    expect(afterRetry[0]?.repositoriesSyncedAt).toBeInstanceOf(Date);

    expect(
      afterRetry[0]?.repositorySyncGeneration
    ).toBe(2);
  });

  // ---------------------------------------------------------------------------
  // Changes made on GitHub after connecting
  // ---------------------------------------------------------------------------

  describe("installation state", () => {
    const suspendedAt = "2026-12-21T09:00:00Z";

    async function connect() {
      const owner = await createActor();
      const installation = makeInstallation();

      await connectInstallation(owner, installation, [
        makeRepository(2101)
      ]);

      return { owner, installation };
    }

    const refresh = (owner: TestActor, installationId: string) =>
      request(app)
        .post(repositorySyncPath(owner.workspaceId))
        .set("Cookie", owner.cookie)
        .send({ installationId });

    it("follows signed suspend, unsuspend and deleted events", async () => {
      const { installation } = await connect();
      const { installation: other } = await connect();

      const suspended = await sendInstallationEvent("suspend", {
        id: installation.id,
        suspended_at: suspendedAt
      });

      expect(suspended.status).toBe(202);
      expect(suspended.body.ignored).toBeUndefined();
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "suspended", suspendedAt: new Date(suspendedAt) }
      ]);

      await sendInstallationEvent("unsuspend", {
        id: installation.id,
        suspended_at: null
      });
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "active", suspendedAt: null }
      ]);

      await sendInstallationEvent("deleted", { id: installation.id });
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "removed", removedAt: expect.any(Date) }
      ]);

      // Removal is final, whatever arrives late.
      const late = await sendInstallationEvent("unsuspend", {
        id: installation.id
      });

      expect(late.body.ignored).toBe(true);
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "removed" }
      ]);

      expect(await findInstallation(other.id)).toMatchObject([
        { status: "active" }
      ]);
    });

    it("rejects forged and malformed events, and links nothing", async () => {
      const { installation } = await connect();
      const unknownId = nextGithubId();

      const forged = await sendInstallationEvent(
        "deleted",
        { id: installation.id },
        "another-secret-with-at-least-32-characters"
      );
      const malformed = await sendInstallationEvent("suspend", {
        id: installation.id,
        suspended_at: null
      });
      const unknown = await sendInstallationEvent("deleted", {
        id: unknownId
      });
      const created = await sendInstallationEvent("created", {
        id: unknownId
      });

      expect(forged.status).toBe(401);
      expect(malformed.status).toBe(400);
      expect(unknown.body.ignored).toBe(true);
      expect(created.body.reason).toBe("unsupported_event");

      expect(await findInstallation(unknownId)).toHaveLength(0);
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "active" }
      ]);
    });

    it("lets an account be connected again after an uninstall", async () => {
      const { owner, installation } = await connect();
      const reinstalled = makeInstallation({
        accountId: installation.account.id
      });

      const refused = await connectInstallation(owner, reinstalled, []);

      expect(refused.body.error).toBe("github_installation_conflict");

      await sendInstallationEvent("deleted", { id: installation.id });

      const accepted = await connectInstallation(owner, reinstalled, []);

      expect(accepted.body.status).toBe("connected");
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "removed" }
      ]);
      expect(await findInstallation(reinstalled.id)).toMatchObject([
        { status: "active" }
      ]);
    });

    it("corrects the state on refresh when an event was missed", async () => {
      const { owner, installation } = await connect();

      installationSuspendedAt = suspendedAt;

      const whileSuspended = await refresh(owner, installation.id);

      expect(whileSuspended.status).toBe(409);
      expect(whileSuspended.body.error).toBe(
        "github_installation_not_active"
      );
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "suspended" }
      ]);

      installationSuspendedAt = null;

      expect((await refresh(owner, installation.id)).status).toBe(200);
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "active", repositorySelection: "all" }
      ]);

      installationRemoved = true;

      expect((await refresh(owner, installation.id)).status).toBe(409);
      expect(await findInstallation(installation.id)).toMatchObject([
        { status: "removed" }
      ]);
    });
  });

  // ---------------------------------------------------------------------------
  // Workspace repository catalogue
  // ---------------------------------------------------------------------------

  it("allows workspace members to read only their own synchronized repository catalogue", async () => {
    const owner = await createActor("owner");

    const member = await createWorkspaceMember(
      owner.workspaceId,
      "member"
    );

    const unrelatedOwner = await createActor("owner");

    const installation = makeInstallation();

    const initialRepositories = [
      makeRepository(3001),
      makeRepository(3002)
    ];

    const callbackResponse = await connectInstallation(
      owner,
      installation,
      initialRepositories
    );

    expect(callbackResponse.status).toBe(200);

    const memberResponse = await request(app)
      .get(repositoriesPath(owner.workspaceId))
      .set("Cookie", member.cookie);

    expect(memberResponse.status).toBe(200);

    expect(memberResponse.body.installations).toHaveLength(1);

    const connectedInstallation =
      memberResponse.body.installations[0];

    expect(connectedInstallation).toMatchObject({
      installationId: installation.id,
      accountLogin: installation.account.login,
      status: "active",
      repositorySyncGeneration: 1
    });

    expect(
      connectedInstallation.repositories
    ).toHaveLength(2);

    expect(
      connectedInstallation.repositories.map(
        (repository: { repositoryId: string }) =>
          repository.repositoryId
      )
    ).toEqual(["3001", "3002"]);

    // Internal installation database UUIDs must not be exposed.
    expect(connectedInstallation).not.toHaveProperty("id");

    // Another workspace cannot read this workspace's catalogue.
    const foreignResponse = await request(app)
      .get(repositoriesPath(owner.workspaceId))
      .set("Cookie", unrelatedOwner.cookie);

    expect(foreignResponse.status).toBe(404);

    expect(foreignResponse.body).toEqual({
      error: "workspace_not_found"
    });
  });

  // ---------------------------------------------------------------------------
  // Repository workflow discovery
  // ---------------------------------------------------------------------------

  it(
    "allows workspace members to discover workflows for their synchronized repositories",
    async () => {
      const owner = await createActor("owner");

      const member = await createWorkspaceMember(
        owner.workspaceId,
        "member"
      );

      const installation = makeInstallation();

      const repository = makeRepository(6101, {
        fullName: "commitopsy/repository-6101",
        htmlUrl:
          "https://github.com/commitopsy/repository-6101"
      });

      const callbackResponse = await connectInstallation(
        owner,
        installation,
        [repository]
      );

      expect(callbackResponse.status).toBe(200);

      workflowSnapshot = [
        makeWorkflow(
          7001,
          repository.fullName
        ),
        {
          ...makeWorkflow(
            7002,
            repository.fullName
          ),
          name: "Pull request checks",
          path: ".github/workflows/ci.yml"
        }
      ];

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            owner.workspaceId,
            repository.id,
            installation.id
          )
        )
        .set("Cookie", member.cookie);

      expect(response.status).toBe(200);

      expect(response.body.workflows).toEqual([
        {
          id: "7001",
          name: "Workflow 7001",
          path: ".github/workflows/workflow-7001.yml",
          state: "active",
          htmlUrl:
            "https://github.com/commitopsy/repository-6101/actions/workflows/7001"
        },
        {
          id: "7002",
          name: "Pull request checks",
          path: ".github/workflows/ci.yml",
          state: "active",
          htmlUrl:
            "https://github.com/commitopsy/repository-6101/actions/workflows/7002"
        }
      ]);
    }
  );

  it(
    "rejects unauthenticated workflow discovery requests",
    async () => {
      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            "00000000-0000-4000-8000-000000000001",
            "6101",
            "12345"
          )
        );

      expect(response.status).toBe(401);

      expect(response.body).toEqual({
        error: "unauthorized"
      });
    }
  );

  it(
    "prevents a workspace from discovering another workspace's installation workflows",
    async () => {
      const ownerA = await createActor("owner");
      const ownerB = await createActor("owner");

      const installationA = makeInstallation();
      const installationB = makeInstallation();

      const responseA = await connectInstallation(
        ownerA,
        installationA,
        [makeRepository(6201)]
      );

      const responseB = await connectInstallation(
        ownerB,
        installationB,
        [makeRepository(6202)]
      );

      expect(responseA.status).toBe(200);
      expect(responseB.status).toBe(200);

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            ownerA.workspaceId,
            "6202",
            installationB.id
          )
        )
        .set("Cookie", ownerA.cookie);

      expect(response.status).toBe(404);

      expect(response.body).toEqual({
        error: "github_installation_not_found"
      });
    }
  );

  it(
    "does not expose another workspace's repository through a locally owned installation",
    async () => {
      const ownerA = await createActor("owner");
      const ownerB = await createActor("owner");

      const installationA = makeInstallation();
      const installationB = makeInstallation();

      const responseA = await connectInstallation(
        ownerA,
        installationA,
        [makeRepository(6251)]
      );

      const responseB = await connectInstallation(
        ownerB,
        installationB,
        [makeRepository(6252)]
      );

      expect(responseA.status).toBe(200);
      expect(responseB.status).toBe(200);

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            ownerA.workspaceId,
            "6252",
            installationA.id
          )
        )
        .set("Cookie", ownerA.cookie);

      expect(response.status).toBe(404);

      expect(response.body).toEqual({
        error: "github_repository_not_available"
      });
    }
  );

  it(
    "rejects workflow discovery for repositories not in the synchronized installation catalogue",
    async () => {
      const owner = await createActor("owner");

      const installation = makeInstallation();

      const callbackResponse = await connectInstallation(
        owner,
        installation,
        [makeRepository(6301)]
      );

      expect(callbackResponse.status).toBe(200);

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            owner.workspaceId,
            "6302",
            installation.id
          )
        )
        .set("Cookie", owner.cookie);

      expect(response.status).toBe(404);

      expect(response.body).toEqual({
        error: "github_repository_not_available"
      });
    }
  );

  it(
    "rejects workflow discovery when the installation is suspended",
    async () => {
      const owner = await createActor("owner");

      const installation = makeInstallation();

      const callbackResponse = await connectInstallation(
        owner,
        installation,
        [makeRepository(6401)]
      );

      expect(callbackResponse.status).toBe(200);

      const suspendedAt = new Date();

      await db
        .update(githubAppInstallations)
        .set({
          status: "suspended",
          suspendedAt,
          updatedAt: suspendedAt
        })
        .where(
          eq(
            githubAppInstallations.installationId,
            installation.id
          )
        );

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            owner.workspaceId,
            "6401",
            installation.id
          )
        )
        .set("Cookie", owner.cookie);

      expect(response.status).toBe(409);

      expect(response.body).toEqual({
        error: "github_installation_not_active"
      });
    }
  );

  it(
    "returns a stable error when GitHub workflow discovery fails",
    async () => {
      const owner = await createActor("owner");

      const installation = makeInstallation();

      const callbackResponse = await connectInstallation(
        owner,
        installation,
        [makeRepository(6501)]
      );

      expect(callbackResponse.status).toBe(200);

      workflowApiFailure = true;

      const response = await request(app)
        .get(
          repositoryWorkflowsPath(
            owner.workspaceId,
            "6501",
            installation.id
          )
        )
        .set("Cookie", owner.cookie);

      expect(response.status).toBe(502);

      expect(response.body).toEqual({
        error: "github_workflow_discovery_failed"
      });
    }
  );

  it(
    "rejects malformed workflow discovery identifiers",
    async () => {
      const owner = await createActor("owner");

      const response = await request(app)
        .get(
          `/api/workspaces/${owner.workspaceId}` +
          `/github-app/repositories/invalid/workflows` +
          `?installationId=${nextGithubId()}`
        )
        .set("Cookie", owner.cookie);

      expect(response.status).toBe(400);

      expect(response.body).toEqual({
        error: "invalid_github_repository_id"
      });
    }
  );

  // ---------------------------------------------------------------------------
  // Manual synchronization authorization and ownership
  // ---------------------------------------------------------------------------

  it("allows owners to refresh repositories, rejects member refreshes and prevents cross-workspace synchronization", async () => {
    const ownerA = await createActor("owner");

    const memberA = await createWorkspaceMember(
      ownerA.workspaceId,
      "member"
    );

    const ownerB = await createActor("owner");

    const installationA = makeInstallation();
    const installationB = makeInstallation();

    const firstInstallationResponse =
      await connectInstallation(
        ownerA,
        installationA,
        [makeRepository(4001)]
      );

    expect(firstInstallationResponse.status).toBe(200);

    const secondInstallationResponse =
      await connectInstallation(
        ownerB,
        installationB,
        [makeRepository(5001)]
      );

    expect(secondInstallationResponse.status).toBe(200);

    // Members can read the catalogue but cannot trigger a refresh.
    const memberRefresh = await request(app)
      .post(repositorySyncPath(ownerA.workspaceId))
      .set("Cookie", memberA.cookie)
      .send({
        installationId: installationA.id
      });

    expect(memberRefresh.status).toBe(403);

    expect(memberRefresh.body).toEqual({
      error: "insufficient_workspace_permissions"
    });

    // An owner cannot synchronize another workspace's installation
    // merely by supplying its GitHub installation ID.
    const foreignInstallationRefresh = await request(app)
      .post(repositorySyncPath(ownerA.workspaceId))
      .set("Cookie", ownerA.cookie)
      .send({
        installationId: installationB.id
      });

    expect(foreignInstallationRefresh.status).toBe(404);

    expect(foreignInstallationRefresh.body).toEqual({
      error: "github_installation_not_found"
    });

    // A malformed body must be rejected.
    const malformedRefresh = await request(app)
      .post(repositorySyncPath(ownerA.workspaceId))
      .set("Cookie", ownerA.cookie)
      .send({
        installationId: installationA.id,
        workspaceId: ownerB.workspaceId
      });

    expect(malformedRefresh.status).toBe(400);

    expect(malformedRefresh.body).toEqual({
      error: "invalid_github_repository_sync_input"
    });

    // The legitimate owner can refresh their installation.
    repositorySnapshot = [
      makeRepository(4001, {
        name: "repository-4001-renamed",
        fullName: "commitopsy/repository-4001-renamed"
      }),
      makeRepository(4002)
    ];

    const ownerRefresh = await request(app)
      .post(repositorySyncPath(ownerA.workspaceId))
      .set("Cookie", ownerA.cookie)
      .send({
        installationId: installationA.id
      });

    expect(ownerRefresh.status).toBe(200);

    expect(ownerRefresh.body).toEqual({
      status: "synced",
      generation: 2,
      repositoryCount: 2
    });

    const catalogue = await request(app)
      .get(repositoriesPath(ownerA.workspaceId))
      .set("Cookie", memberA.cookie);

    expect(catalogue.status).toBe(200);

    const repositories =
      catalogue.body.installations[0].repositories;

    expect(repositories).toHaveLength(2);

    expect(
      repositories.map(
        (repository: { repositoryId: string }) =>
          repository.repositoryId
      )
    ).toEqual(["4001", "4002"]);

    expect(
      repositories[0]?.name
    ).toBe("repository-4001-renamed");
  });

  // ---------------------------------------------------------------------------
  // Callback input validation
  // ---------------------------------------------------------------------------

  it("returns browsers to the app when their session has expired", async () => {
    for (const path of ["setup", "oauth/callback"]) {
      const response = await request(app)
        .get(`/api/github-app/${path}`)
        .set("Accept", "text/html");

      expect(response.status).toBe(303);
      expect(response.headers.location).toBe(
        "/github/connection?error=unauthorized"
      );
    }
  });

  it("rejects malformed GitHub setup callback parameters", async () => {
    const owner = await createActor();

    const response = await request(app)
      .get("/api/github-app/setup")
      .set("Cookie", owner.cookie)
      .query({
        state: "invalid-state",
        installation_id: "not-a-numeric-id",
        setup_action: "install"
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "invalid_github_installation_callback"
    });

    expect(
      githubClient.exchangeCodeForUserToken
    ).not.toHaveBeenCalled();
  });
});
