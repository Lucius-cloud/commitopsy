export const WORKSPACE_ID = "3f0c1a52-6f0e-4c56-9a57-0d8f4f0f7a11";
export const OTHER_WORKSPACE_ID = "b1c7d1de-51a9-4b7e-8f5c-6a2f0f9d2c22";

export const me = {
  user: {
    id: "u1",
    name: "Priya Raman",
    email: "priya@example.com",
    image: null
  }
};

export const workspace = (over = {}) => ({
  id: WORKSPACE_ID,
  name: "Priya Raman's Workspace",
  role: "owner",
  isPersonal: true,
  ...over
});

export const endpoint = (over = {}) => ({
  id: 1,
  workspaceId: WORKSPACE_ID,
  name: "Checkout API",
  url: "https://checkout.example.com/health",
  intervalSeconds: 60,
  enabled: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  ...over
});

export const incident = (over = {}) => ({
  id: 7,
  status: "open",
  startedAt: "2026-12-20T14:02:11.000Z",
  detectedAt: "2026-12-20T14:03:11.000Z",
  recoveredAt: null,
  resolvedAt: null,
  createdAt: "2026-12-20T14:03:11.000Z",
  updatedAt: "2026-12-20T14:03:11.000Z",
  endpoint: {
    id: 1,
    name: "Checkout API",
    url: "https://checkout.example.com/health",
    enabled: true
  },
  ...over
});

export const repository = (over = {}) => ({
  repositoryId: "1001",
  fullName: "northwind/checkout",
  visibility: "private",
  archived: false,
  disabled: false,
  ...over
});

export const installation = (over = {}) => ({
  installationId: "42",
  accountLogin: "northwind",
  accountType: "Organization",
  repositorySelection: "selected",
  status: "active",
  repositorySyncGeneration: 1,
  repositoriesSyncedAt: "2026-12-19T08:00:00.000Z",
  repositories: [
    repository(),
    repository({ repositoryId: "1002", fullName: "northwind/accounts" })
  ],
  ...over
});

const FAILURE = Date.parse("2026-12-20T14:02:11.000Z");

/** Minutes from the first failure, as the API writes times. */
export const at = (minutes: number) =>
  new Date(FAILURE + minutes * 60_000).toISOString();

const SHA = "4f2c9d1".padEnd(40, "0");

export const run = (over = {}) => ({
  repositoryId: "1001",
  repositoryFullName: "northwind/checkout",
  workflowName: "Deploy",
  runId: "5001",
  runAttempt: 1,
  startedAt: at(-9),
  completedAt: at(-3),
  headSha: SHA,
  branch: "main",
  triggeringEvent: "push",
  trigger: "push",
  htmlUrl: "https://github.com/northwind/checkout/actions/runs/5001",
  associationExclusion: null,
  windowOverlap: "confirmed",
  stateAtIncident: "completed",
  conclusionAtIncident: "success",
  latestConclusion: "success",
  conflicts: [],
  deployments: [linkedDeployment()],
  push: { status: "triggering_push" },
  ...over
});

export const linkedDeployment = (over = {}) => ({
  deploymentId: "7001",
  basis: "workflow_run_id",
  createdAt: at(-5),
  environment: "production",
  matchesMappedEnvironment: true,
  matchesRunCommit: true,
  sameMappingVersion: true,
  ...over
});

export const deploymentStatus = (over = {}) => ({
  id: 31,
  repositoryId: "1001",
  repositoryFullName: "northwind/checkout",
  deploymentId: "7001",
  environment: "production",
  state: "success",
  commitSha: SHA,
  occurredAt: at(-3.5),
  deploymentCreatedAt: at(-5),
  ...over
});

export const check = (id: number, minutes: number) => ({
  id,
  checkedAt: at(minutes),
  outcome: (minutes < 0 ? "healthy" : "unhealthy") as "healthy" | "unhealthy",
  httpStatus: minutes < 0 ? 200 : 503,
  latencyMs: 84,
  failureCode: minutes < 0 ? null : "http_error"
});

/** A deployment that passes every check, apart from those named. */
export const candidate = (
  over = {},
  outcomes: Record<string, string> = {}
) => ({
  deploymentId: "7001",
  repositoryFullName: "northwind/checkout",
  environment: "production",
  commitSha: SHA,
  createdAt: at(-5),
  state: "success",
  reportedAt: at(-3.5),
  goingOut: false,
  verdict: "fits",
  checks: [
    "environment",
    "github_access",
    "recorded",
    "records_agree",
    "succeeded",
    "in_window",
    "linked"
  ].map((check) => ({ check, outcome: outcomes[check] ?? "passed" })),
  ...over
});

/** A failure at 14:02:11, after one deployment that GitHub links to a run. */
export const investigation = (over = {}) => ({
  incident: {
    id: 7,
    status: "resolved",
    startedAt: at(0),
    detectedAt: at(1),
    recoveredAt: at(12),
    resolvedAt: at(13)
  },
  endpoint: endpoint(),
  healthChecks: [
    ...Array.from({ length: 27 }, (_, index) => check(index + 1, index - 15)),
    { ...check(28, -1), checkedAt: at(12) },
    { ...check(29, -1), checkedAt: at(13) }
  ],
  healthCheckEvidence: {
    firstFailureResultId: 16,
    confirmingFailureResultId: 17,
    firstRecoveryResultId: 28,
    confirmingRecoveryResultId: 29
  },
  deploymentSources: [
    {
      id: 3,
      repositoryFullName: "northwind/checkout",
      environment: "production",
      productionWorkflowPath: ".github/workflows/deploy.yml",
      createdAt: "2026-11-01T09:00:00.000Z",
      retiredAt: null,
      provenanceVerified: true
    }
  ],
  deploymentStatuses: [deploymentStatus()],
  correlation: {
    outcome: "associated",
    deployment: {
      deploymentId: "7001",
      environment: "production",
      successfulStatusAt: at(-3.5)
    }
  },
  deploymentDecision: {
    candidates: [
      candidate(),
      candidate(
        {
          deploymentId: "7003",
          environment: "staging",
          reportedAt: at(-2),
          verdict: "ruled_out"
        },
        { environment: "failed" }
      ),
      candidate(
        {
          deploymentId: "6999",
          createdAt: at(-20),
          reportedAt: at(-19),
          verdict: "ruled_out"
        },
        { in_window: "failed" }
      )
    ],
    truncated: false
  },
  workflowEvidence: {
    correlationWindowMs: 900_000,
    causation: "not_established",
    association: {
      outcome: "deployment_linked",
      runId: "5001",
      runAttempt: 1,
      deploymentIds: ["7001"]
    },
    runs: [run()],
    excluded: [],
    truncation: { workflowRuns: false, deployments: false, pushes: false }
  },
  truncation: { healthChecks: false, deploymentStatuses: false },
  ...over
});

export const INVESTIGATION = `GET /api/workspaces/${WORKSPACE_ID}/incidents/7/investigation`;

export type Reply = [status: number, body: unknown];
export type Replies = Record<string, Reply>;

const base = `/api/workspaces/${WORKSPACE_ID}`;

export const ENDPOINT = `${base}/endpoints/1`;

export const source = (over = {}) => ({
  id: 3,
  installationRecordId: "0d9b1c9e-5a55-4a54-8a43-3b1f1f7f0a01",
  repositoryId: "1001",
  repositoryFullName: "northwind/checkout",
  environment: "production",
  productionWorkflowId: "2001",
  productionWorkflowPath: ".github/workflows/deploy.yml",
  createdAt: "2026-11-01T09:00:00.000Z",
  retiredAt: null,
  ...over
});

export const workflow = (over = {}) => ({
  id: "2001",
  name: "Deploy",
  path: ".github/workflows/deploy.yml",
  state: "active",
  ...over
});

/** Newest first, as the API lists them. The last one ran a moment ago. */
export const history = (outcomes: boolean[], over = {}) => ({
  healthChecks: outcomes.map((healthy, index) => ({
    ...check(1000 - index, healthy ? -1 : 0),
    latencyMs: 60 + ((index * 37) % 90),
    checkedAt: new Date(Date.now() - 5_000 - index * 60_000).toISOString()
  })),
  page: { limit: 100, hasMore: false, nextCursor: null, ...over }
});

/** API replies for a signed-in owner, keyed by "METHOD path". */
export const replies = (over: Replies = {}): Replies => ({
  "GET /api/me": [200, me],
  "GET /api/workspaces": [200, { workspaces: [workspace()] }],
  [`GET ${base}/endpoints`]: [200, { endpoints: [endpoint()] }],
  [`GET ${ENDPOINT}`]: [200, { endpoint: endpoint() }],
  [`GET ${ENDPOINT}/health-history`]: [200, history([true, true, true])],
  [`GET ${ENDPOINT}/deployment-sources`]: [200, { deploymentSources: [] }],
  [`GET ${base}/github-app/repositories/1001/workflows`]: [
    200,
    {
      workflows: [
        workflow(),
        workflow({
          id: "2002",
          name: "Tests",
          path: ".github/workflows/test.yml"
        })
      ]
    }
  ],
  [`GET ${base}/incidents`]: [
    200,
    { incidents: [], page: { limit: 100, hasMore: false, nextCursor: null } }
  ],
  [`GET ${base}/github-app/repositories`]: [
    200,
    { installations: [installation()] }
  ],
  ...over
});

export const signedOut = replies({
  "GET /api/me": [401, { error: "unauthorized" }],
  "GET /api/workspaces": [401, { error: "unauthorized" }]
});
