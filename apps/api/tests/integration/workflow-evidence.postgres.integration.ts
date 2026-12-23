import "dotenv/config";

import { randomInt, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "../../src/db/schema.js";

import {
  endpointDeploymentSources,
  githubAppInstallations,
  githubAppRepositories,
  githubEvents,
  healthCheckResults,
  incidents,
  monitoredEndpoints,
  workspaces
} from "../../src/db/schema.js";

import {
  DrizzleGithubEventRepository
} from "../../src/db/event-repository.js";

import {
  DrizzleHealthCheckRepository
} from "../../src/db/health-check-repository.js";

import {
  DrizzleWorkflowEvidenceRepository
} from "../../src/db/workflow-evidence-repository.js";

import { normalizeGithubEvent } from "../../src/github/normalize-event.js";

// -----------------------------------------------------------------------------
// Database configuration and safety checks
// -----------------------------------------------------------------------------

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL is required for PostgreSQL integration tests"
  );
}

const parsedDatabaseUrl = new URL(databaseUrl);

if (
  !["localhost", "127.0.0.1", "[::1]"].includes(
    parsedDatabaseUrl.hostname
  ) ||
  parsedDatabaseUrl.pathname !== "/commitopsy_dev"
) {
  throw new Error(
    "Integration tests may only use the local commitopsy_dev database"
  );
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
  connectionTimeoutMillis: 5_000
});

const queries: Array<{ text: string; params: unknown[] }> = [];

const db = drizzle(pool, {
  schema,
  logger: {
    logQuery: (text, params) => {
      queries.push({ text, params });
    }
  }
});

const healthChecks = new DrizzleHealthCheckRepository(db);
const repository = new DrizzleWorkflowEvidenceRepository(db);

// -----------------------------------------------------------------------------
// Fixtures. Every created row is tracked, and only those are deleted.
// -----------------------------------------------------------------------------

const workspaceIds: string[] = [];
const endpointIds: number[] = [];
const installationIds: string[] = [];
const repositoryIds: string[] = [];

const WORKFLOW = 2001;
const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const MINUTE = 60 * 1000;
const HOUR = 60;
const DAY = 24 * HOUR;

function numericId(): string {
  return `${Date.now()}${randomInt(100, 1000)}`;
}

function first<T>(rows: T[]): T {
  const row = rows[0];

  if (!row) {
    throw new Error("Failed to create an integration test fixture");
  }

  return row;
}

async function createWorkspace(): Promise<string> {
  const { id } = first(
    await db
      .insert(workspaces)
      .values({ name: `Workflow evidence ${randomUUID()}` })
      .returning({ id: workspaces.id })
  );

  workspaceIds.push(id);

  return id;
}

async function createInstallation(workspaceId: string): Promise<string> {
  const now = new Date();

  const { id } = first(
    await db
      .insert(githubAppInstallations)
      .values({
        workspaceId,
        installationId: numericId(),
        accountId: numericId(),
        accountLogin: `commitopsy-${randomUUID().slice(0, 12)}`,
        accountType: "Organization",
        repositorySelection: "selected",
        permissions: {},
        events: [],
        status: "active",
        linkedByUserId: null,
        suspendedAt: null,
        removedAt: null,
        githubCreatedAt: now,
        repositorySyncGeneration: 1,
        repositoriesSyncedAt: now,
        updatedAt: now
      })
      .returning({ id: githubAppInstallations.id })
  );

  installationIds.push(id);

  return id;
}

interface MappingOptions {
  installationId?: string | null;
  workflowId?: number | null;
  repositoryId?: string;
  from?: number;
  to?: number | null;
}

/** One endpoint with an incident. Times are minutes from its start. */
async function createScenario(mappingOptions: MappingOptions[] = [{}]) {
  const workspaceId = await createWorkspace();
  const installationId = await createInstallation(workspaceId);

  const repositoryId = numericId();
  repositoryIds.push(repositoryId);

  const { id: endpointId } = first(
    await db
      .insert(monitoredEndpoints)
      .values({
        workspaceId,
        name: "Workflow evidence",
        url: `https://${randomUUID()}.example.invalid/health`,
        intervalSeconds: 30,
        enabled: true
      })
      .returning({ id: monitoredEndpoints.id })
  );

  endpointIds.push(endpointId);

  for (let count = 0; count < 2; count += 1) {
    await healthChecks.saveResult({
      endpointId,
      outcome: "unhealthy",
      httpStatus: 503,
      latencyMs: 25,
      failureCode: "http_error"
    });
  }

  const incident = first(
    await db
      .select({ id: incidents.id, startedAt: incidents.startedAt })
      .from(incidents)
      .where(eq(incidents.endpointId, endpointId))
  );

  const at = (minutes: number) =>
    new Date(incident.startedAt.getTime() + minutes * MINUTE);

  async function addMapping(options: MappingOptions = {}) {
    const workflowId =
      options.workflowId === undefined ? WORKFLOW : options.workflowId;

    return first(
      await db
        .insert(endpointDeploymentSources)
        .values({
          endpointId,
          installationRecordId:
            options.installationId === undefined
              ? installationId
              : options.installationId,
          repositoryId: options.repositoryId ?? repositoryId,
          repositoryFullName: "acme/service",
          environment: "production",
          productionWorkflowId:
            workflowId === null ? null : String(workflowId),
          productionWorkflowPath:
            workflowId === null ? null : ".github/workflows/deploy.yml",
          createdAt: at(options.from ?? -90 * DAY),
          retiredAt:
            options.to === undefined || options.to === null
              ? null
              : at(options.to)
        })
        .returning({ id: endpointDeploymentSources.id })
    ).id;
  }

  const mappingIds: number[] = [];

  for (const options of mappingOptions) {
    mappingIds.push(await addMapping(options));
  }

  /** Persists a payload exactly as the webhook path normalizes it. */
  async function save(
    eventName: string,
    payload: Record<string, unknown>,
    source: { installationId?: string | null; repositoryId?: string } = {}
  ): Promise<number> {
    const event = normalizeGithubEvent(eventName, randomUUID(), {
      repository: {
        id: Number(source.repositoryId ?? repositoryId),
        full_name: "acme/service"
      },
      ...payload
    });

    if (!event) {
      throw new Error("The fixture payload was not normalized");
    }

    return first(
      await db
        .insert(githubEvents)
        .values({
          ...event,
          installationRecordId:
            source.installationId === undefined
              ? installationId
              : source.installationId
        })
        .returning({ id: githubEvents.id })
    ).id;
  }

  /** Saves a completed event, or an in_progress one when end is null. */
  const run = (
    start: number,
    end: number | null,
    overrides: Record<string, unknown> = {},
    source: { installationId?: string | null; repositoryId?: string } = {}
  ) =>
    save(
      "workflow_run",
      {
        action: end === null ? "in_progress" : "completed",
        workflow_run: {
          id: 5001,
          name: "Deploy",
          run_number: 1,
          run_attempt: 1,
          workflow_id: WORKFLOW,
          head_branch: "main",
          head_sha: SHA,
          html_url: "https://github.com/acme/service/actions/runs/5001",
          event: "push",
          status: end === null ? "in_progress" : "completed",
          conclusion: end === null ? null : "success",
          created_at: at(start).toISOString(),
          run_started_at: at(start).toISOString(),
          updated_at: at(end ?? start).toISOString(),
          ...overrides
        }
      },
      source
    );

  const deploy = (
    id: number,
    created: number,
    workflowRun: { id: number; run_attempt?: number } | null,
    sha: string = SHA,
    source: { installationId?: string | null } = {},
    eventName: "deployment" | "deployment_status" = "deployment"
  ) =>
    save(
      eventName,
      {
        action: "created",
        ...(eventName === "deployment_status" && {
          deployment_status: {
            id: 8001,
            state: "success",
            created_at: at(created).toISOString()
          }
        }),
        deployment: {
          id,
          sha,
          environment: "production",
          created_at: at(created).toISOString()
        },
        workflow_run: workflowRun
      },
      source
    );

  const push = (sha: string = SHA) =>
    save("push", {
      ref: "refs/heads/main",
      before: "0".repeat(40),
      after: sha,
      commits: []
    });

  const evidence = async (
    using: DrizzleWorkflowEvidenceRepository = repository
  ) => {
    const result = await using.getForWorkspace({
      incidentId: incident.id,
      workspaceId
    });

    if (!result) {
      throw new Error("Expected the incident to be found");
    }

    return result;
  };

  return {
    workspaceId,
    installationId,
    repositoryId,
    incidentId: incident.id,
    mappingIds,
    addMapping,
    run,
    deploy,
    push,
    evidence
  };
}

const truncated = {
  outcome: "insufficient_evidence",
  reason: "evidence_truncated"
};

// -----------------------------------------------------------------------------
// PostgreSQL integration tests
// -----------------------------------------------------------------------------

describe("Workflow evidence PostgreSQL integration", () => {
  beforeAll(async () => {
    const { rows } = await pool.query<{ count: number }>(`
      SELECT count(*)::int AS count
      FROM pg_indexes
      WHERE schemaname = 'public' AND indexname IN (
        'github_events_workflow_run_lookup_idx',
        'github_events_deployment_run_link_idx',
        'github_events_commit_lookup_idx'
      )
    `);

    expect(rows[0]?.count, "migration 0009 must be applied").toBe(3);
  });

  afterAll(async () => {
    try {
      // Children before parents. inArray with an empty list matches nothing.
      await db
        .delete(githubEvents)
        .where(inArray(githubEvents.repositoryId, repositoryIds));
      await db
        .delete(incidents)
        .where(inArray(incidents.endpointId, endpointIds));
      await db
        .delete(healthCheckResults)
        .where(inArray(healthCheckResults.endpointId, endpointIds));
      await db
        .delete(endpointDeploymentSources)
        .where(inArray(endpointDeploymentSources.endpointId, endpointIds));
      await db
        .delete(monitoredEndpoints)
        .where(inArray(monitoredEndpoints.id, endpointIds));
      await db
        .delete(githubAppRepositories)
        .where(
          inArray(
            githubAppRepositories.installationRecordId,
            installationIds
          )
        );
      await db
        .delete(githubAppInstallations)
        .where(inArray(githubAppInstallations.id, installationIds));
      await db
        .delete(workspaces)
        .where(inArray(workspaces.id, workspaceIds));
    } finally {
      await pool.end();
    }
  });

  // ---------------------------------------------------------------------------
  // Association strength
  // ---------------------------------------------------------------------------

  it("links a run to its deployment and triggering push", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 });
    await scenario.push();

    expect(await scenario.evidence()).toMatchObject({
      causation: "not_established",
      association: {
        outcome: "deployment_linked",
        runId: "5001",
        runAttempt: 1,
        deploymentIds: ["7001"]
      },
      runs: [
        {
          workflowId: String(WORKFLOW),
          trigger: "push",
          deployments: [{ basis: "workflow_run_id" }],
          push: { status: "triggering_push" }
        }
      ],
      excluded: [],
      truncation: {
        workflowRuns: false,
        deployments: false,
        pushes: false
      }
    });
  });

  it("distinguishes a shared commit from an observed run", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5, { event: "workflow_dispatch" });

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed" },
      runs: [{ trigger: "manual", deployments: [] }]
    });

    await scenario.deploy(7001, -8, null);

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "commit_associated" },
      runs: [{ deployments: [{ basis: "same_commit" }] }]
    });
  });

  it("does not choose an attempt when the link omits it", async () => {
    const scenario = await createScenario();
    // The first attempt ended before the window; only the second is relevant.
    await scenario.run(-120, -100);
    await scenario.run(-10, -5, { run_attempt: 2 });
    await scenario.deploy(7001, -8, { id: 5001 });

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed", runAttempt: 2 },
      runs: [{ deployments: [] }],
      excluded: [
        { evidence: "deployment", reason: "incomplete_deployment_link" }
      ]
    });
  });

  it.each([
    // Neither event shares the run's commit, and only one names the run.
    ["run ID", { id: 5001, run_attempt: 1 }, OTHER_SHA],
    // The contradictory event shares neither its commit nor its run.
    ["commit", null, SHA]
  ])("loads contradictory events of a deployment found by %s", async (
    _label,
    link,
    sha
  ) => {
    const scenario = await createScenario();
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, link, sha);
    await scenario.deploy(
      7001,
      -8,
      { id: 6001, run_attempt: 1 },
      OTHER_SHA,
      {},
      "deployment_status"
    );

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "ambiguous",
        reason: "conflicting_evidence"
      },
      runs: [
        {
          conflicts: ["conflicting_deployment_link"],
          deployments: []
        }
      ],
      excluded: [
        {
          evidence: "deployment",
          reason: "conflicting_deployment_link",
          eventCount: 2
        }
      ]
    });
  });

  it("merges the events of one deployment and rejects duplicates", async () => {
    const scenario = await createScenario();
    const link = { id: 5001, run_attempt: 1 };
    const status = () =>
      scenario.deploy(7001, -8, link, SHA, {}, "deployment_status");

    await scenario.run(-10, -5);
    const eventIds = [
      await scenario.deploy(7001, -8, link),
      await status()
    ];

    await expect(scenario.deploy(7001, -8, link)).rejects.toThrow();
    await expect(status()).rejects.toThrow();

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "deployment_linked",
        deploymentIds: ["7001"]
      },
      runs: [{ deployments: [{ eventIds }] }]
    });
  });

  it("does not single out a run beside one it cannot identify", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 });
    // An event of the same attempt is not another run.
    await scenario.run(-10, null, { run_attempt: undefined });

    expect((await scenario.evidence()).association.outcome).toBe(
      "deployment_linked"
    );

    await scenario.run(-9, -4, { id: 5002, run_attempt: undefined });

    expect((await scenario.evidence()).association).toEqual({
      outcome: "ambiguous",
      reason: "unidentified_concurrent_run"
    });
  });

  it("keeps skipped and indirectly triggered runs unattributed", async () => {
    const scenario = await createScenario();
    await scenario.run(-9, -9, { id: 5002, conclusion: "skipped" });
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 });

    expect((await scenario.evidence()).association).toMatchObject({
      outcome: "deployment_linked",
      runId: "5001"
    });

    const chained = await createScenario();
    await chained.run(-10, -5, { event: "workflow_run" });
    await chained.deploy(7001, -8, { id: 5001, run_attempt: 1 });

    expect(await chained.evidence()).toMatchObject({
      association: {
        outcome: "insufficient_evidence",
        reason: "unverified_upstream_origin"
      },
      runs: [{ deployments: [{ basis: "workflow_run_id" }] }]
    });
  });

  it("shows pull request runs without associating them", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5, { event: "pull_request" });
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 });

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "unmatched",
        reason: "no_eligible_production_run"
      },
      runs: [
        {
          triggeringEvent: "pull_request",
          associationExclusion: "pull_request_trigger",
          deployments: [{ basis: "workflow_run_id" }]
        }
      ]
    });
  });

  // ---------------------------------------------------------------------------
  // Candidate period
  // ---------------------------------------------------------------------------

  it("finds a long run that completed after the incident", async () => {
    const scenario = await createScenario();
    await scenario.run(-3 * DAY, 2 * DAY);

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed" },
      runs: [
        {
          stateAtIncident: "active",
          conclusionAtIncident: null,
          latestConclusion: "success"
        }
      ]
    });
  });

  it.each([
    ["1 ms before the window", -15 - 1 / MINUTE, false],
    ["at the window start", -15, true],
    ["1 ms inside the window", -15 + 1 / MINUTE, true]
  ])("applies the default window to a run completed %s", async (
    _label,
    end,
    included
  ) => {
    const scenario = await createScenario();
    await scenario.run(-20, end);

    expect(await scenario.evidence()).toMatchObject({
      correlationWindowMs: 900_000,
      association: { outcome: included ? "run_observed" : "unmatched" }
    });
  });

  it("looks ahead no further than the longest possible run", async () => {
    const within = await createScenario();
    await within.run(-1, 35 * DAY - 1);

    expect((await within.evidence()).runs).toMatchObject([
      { stateAtIncident: "active" }
    ]);

    const beyond = await createScenario();
    await beyond.run(-1, 35 * DAY + 1);

    expect((await beyond.evidence()).runs).toEqual([]);
  });

  it("never uses a run that started after the incident", async () => {
    const scenario = await createScenario();
    await scenario.run(1 / 60, 5);
    await scenario.deploy(7001, -2, { id: 5001, run_attempt: 1 });

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "unmatched" },
      runs: [],
      excluded: []
    });
  });

  it("keeps a stale incomplete run unconfirmed for 24 hours", async () => {
    const recent = await createScenario();
    await recent.run(-30 - 23 * HOUR, null);

    expect(await recent.evidence()).toMatchObject({
      association: {
        outcome: "insufficient_evidence",
        reason: "run_completion_not_observed"
      },
      runs: [
        {
          completionEvidence: "unconfirmed",
          stateAtIncident: "unconfirmed"
        }
      ]
    });

    const old = await createScenario();
    await old.run(-30 - 25 * HOUR, null);

    expect(await old.evidence()).toMatchObject({
      association: { outcome: "unmatched" },
      runs: []
    });
  });

  it("loads a candidate's events from before the lookback", async () => {
    const scenario = await createScenario();
    await scenario.run(-3 * DAY, null, { head_sha: OTHER_SHA });
    await scenario.run(-3 * DAY, -5);

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "ambiguous",
        reason: "conflicting_evidence"
      },
      runs: [{ conflicts: ["conflicting_run_metadata"] }]
    });
  });

  it("loads events that contradict a candidate's start time", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, null);
    // Alone, this event is outside the candidate period.
    await scenario.run(5, 10);

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "ambiguous",
        reason: "conflicting_evidence"
      },
      runs: [{ conflicts: ["conflicting_run_metadata"] }]
    });
  });

  it("ignores other workflows and runs outside the window", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5, { id: 5002, workflow_id: 2002 });
    await scenario.run(-60, -40, { id: 5003 });
    await scenario.run(1, 5, { id: 5004 });

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "unmatched",
        reason: "no_eligible_production_run"
      },
      runs: [],
      excluded: []
    });
  });

  // ---------------------------------------------------------------------------
  // Mapping history
  // ---------------------------------------------------------------------------

  it("resolves the workflow from the mapping active at run start", async () => {
    const scenario = await createScenario([
      { workflowId: 2002, to: -7 },
      { from: -7 }
    ]);

    await scenario.run(-10, -5, { id: 5002, workflow_id: 2002 });
    // Selected now, but not when this run started.
    await scenario.run(-9, -6, { id: 5001 });

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed", runId: "5002" },
      runs: [{ mappingId: scenario.mappingIds[0], workflowId: "2002" }],
      excluded: [{ reason: "workflow_not_selected_at_run_start" }]
    });
  });

  it("does not associate a deployment across mapping versions", async () => {
    // Each scenario changes its mapping two minutes after the run starts.
    const change = [{ to: -8 }, { from: -8 }];
    const link = { id: 5001, run_attempt: 1 };

    const after = await createScenario(change);
    await after.run(-10, -5);
    await after.deploy(7001, -7, link);
    await after.deploy(7002, -7, null);

    expect(await after.evidence()).toMatchObject({
      association: { outcome: "run_observed" },
      runs: [
        {
          mappingId: after.mappingIds[0],
          deployments: [
            { deploymentId: "7001", sameMappingVersion: false }
          ]
        }
      ]
    });

    // Stored after the change, but created before it.
    const before = await createScenario(change);
    await before.run(-10, -5);
    await before.deploy(7001, -9, link);

    expect(await before.evidence()).toMatchObject({
      association: { outcome: "deployment_linked" },
      runs: [{ mappingId: before.mappingIds[0] }]
    });
  });

  it("does not apply a later selection to a legacy mapping's run", async () => {
    const scenario = await createScenario([
      { workflowId: null, to: -8 },
      { from: -8 }
    ]);

    await scenario.run(-10, -5);
    await scenario.deploy(7001, -7, { id: 5001, run_attempt: 1 });

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "unmatched" },
      runs: [],
      excluded: [{ reason: "workflow_not_selected_at_run_start" }]
    });
  });

  it("keeps using a mapping retired after the incident", async () => {
    const scenario = await createScenario([
      { to: 5 },
      { from: 5, workflowId: 2002 }
    ]);

    await scenario.run(-10, -5);

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed" },
      runs: [{ mappingId: scenario.mappingIds[0] }]
    });
  });

  it.each([
    ["no mapping", [], "no_deployment_mapping"],
    [
      "a legacy mapping",
      [{ installationId: null, workflowId: null }],
      "no_verified_deployment_mapping"
    ],
    [
      "no selected workflow",
      [{ workflowId: null }],
      "no_production_workflow_configured"
    ]
  ])("reports %s", async (_label, mappings, reason) => {
    const scenario = await createScenario(mappings);
    await scenario.run(-10, -5);

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "unmatched", reason },
      runs: []
    });
  });

  // ---------------------------------------------------------------------------
  // Isolation and provenance
  // ---------------------------------------------------------------------------

  it("does not reveal an incident to another workspace", async () => {
    const scenario = await createScenario();
    const other = await createScenario();

    expect(
      await repository.getForWorkspace({
        incidentId: scenario.incidentId,
        workspaceId: other.workspaceId
      })
    ).toBeNull();
  });

  it("does not trust an installation of another workspace", async () => {
    const other = await createScenario();
    const scenario = await createScenario([
      { installationId: other.installationId }
    ]);

    await scenario.run(-10, -5, {}, {
      installationId: other.installationId
    });

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "unmatched",
        reason: "no_verified_deployment_mapping"
      },
      runs: [],
      excluded: []
    });
  });

  it("ignores another installation's events for the same repository", async () => {
    const other = await createScenario();
    const scenario = await createScenario();
    const foreign = { installationId: other.installationId };

    await scenario.run(-10, -5);
    await scenario.run(-9, -4, { id: 5002 }, foreign);
    await scenario.deploy(
      7001,
      -8,
      { id: 5001, run_attempt: 1 },
      SHA,
      foreign
    );

    expect(await scenario.evidence()).toMatchObject({
      association: { outcome: "run_observed", runId: "5001" },
      runs: [{ deployments: [] }],
      excluded: []
    });
  });

  it("only counts events without a recorded installation", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5, {}, { installationId: null });

    const result = await scenario.evidence();

    expect(result).toMatchObject({
      association: {
        outcome: "insufficient_evidence",
        reason: "unverified_provenance"
      },
      runs: []
    });

    expect(result.excluded).toEqual([
      {
        evidence: "workflow_run",
        reason: "unverified_provenance",
        eventCount: 1,
        eventIds: []
      }
    ]);
  });

  it("uses legacy events once a verified redelivery vouches for them", async () => {
    const scenario = await createScenario();
    const unverified = { installationId: null };
    const link = { id: 5001, run_attempt: 1 };

    const eventIds = [
      await scenario.run(-10, -5, {}, unverified),
      await scenario.deploy(7001, -8, link, SHA, unverified)
    ];

    expect((await scenario.evidence()).association).toEqual({
      outcome: "insufficient_evidence",
      reason: "unverified_provenance"
    });

    const [installation] = await db
      .select({ githubId: githubAppInstallations.installationId })
      .from(githubAppInstallations)
      .where(eq(githubAppInstallations.id, scenario.installationId));

    await db.insert(githubAppRepositories).values({
      installationRecordId: scenario.installationId,
      repositoryId: scenario.repositoryId,
      name: "service",
      fullName: "acme/service",
      ownerId: "1",
      ownerLogin: "acme",
      visibility: "private",
      isPrivate: true,
      htmlUrl: "https://github.com/acme/service",
      githubCreatedAt: new Date(),
      githubUpdatedAt: new Date(),
      lastSeenSyncGeneration: 1
    });

    const stored = await db
      .select()
      .from(githubEvents)
      .where(inArray(githubEvents.id, eventIds));

    for (const {
      id: _id,
      installationRecordId: _installation,
      receivedAt: _receivedAt,
      ...event
    } of stored) {
      expect(
        await new DrizzleGithubEventRepository(
          db
        ).saveOnceFromInstallation(event, installation!.githubId)
      ).toEqual({ status: "duplicate" });
    }

    expect(await scenario.evidence()).toMatchObject({
      association: {
        outcome: "deployment_linked",
        deploymentIds: ["7001"]
      },
      runs: [
        {
          eventIds: [eventIds[0]],
          deployments: [{ eventIds: [eventIds[1]] }]
        }
      ],
      excluded: []
    });
  });

  // ---------------------------------------------------------------------------
  // Query limits
  // ---------------------------------------------------------------------------

  it("gives a definite result at a limit but not beyond it", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 });
    await scenario.push();

    const limited = new DrizzleWorkflowEvidenceRepository(db, {
      workflowRunEvents: 1,
      deploymentEvents: 1,
      pushEvents: 1
    });

    expect((await scenario.evidence(limited)).association.outcome).toBe(
      "deployment_linked"
    );

    await scenario.push();

    expect(await scenario.evidence(limited)).toMatchObject({
      association: truncated,
      truncation: { pushes: true, deployments: false }
    });

    await scenario.deploy(7002, -7, null);

    expect(await scenario.evidence(limited)).toMatchObject({
      association: truncated,
      truncation: { deployments: true, workflowRuns: false }
    });
  });

  it("reports a run limit reached by candidates or by their other events", async () => {
    const limited = new DrizzleWorkflowEvidenceRepository(db, {
      workflowRunEvents: 1
    });

    const candidates = await createScenario();
    await candidates.run(-10, -5, { event: "pull_request" });
    await candidates.run(-10, -5, { id: 5002, event: "pull_request" });

    const otherEvents = await createScenario();
    await otherEvents.run(-10, -5);
    await otherEvents.run(5, 10, { run_attempt: 2 });

    for (const scenario of [candidates, otherEvents]) {
      expect(await scenario.evidence(limited)).toMatchObject({
        association: truncated,
        truncation: { workflowRuns: true }
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Database behaviour
  // ---------------------------------------------------------------------------

  it("reads one read-only snapshot", async () => {
    const scenario = await createScenario();

    queries.length = 0;
    await scenario.evidence();

    expect(queries[0]?.text).toMatch(
      /^begin isolation level repeatable read read only/i
    );
  });

  it("answers every event query from the migration 0009 indexes", async () => {
    const scenario = await createScenario();
    await scenario.run(-10, -5);
    await scenario.deploy(7001, -8, { id: 5001, run_attempt: 1 }, OTHER_SHA);
    await scenario.push();

    queries.length = 0;
    await scenario.evidence();

    const eventQueries = queries.filter(({ text }) =>
      text.includes('from "github_events"')
    );

    // Candidates, their other events, deployments, siblings and pushes.
    expect(eventQueries).toHaveLength(5);

    const client = await pool.connect();

    try {
      // A private copy of the table and its indexes hides the real one for
      // this transaction, with enough rows for the planner to be selective.
      await client.query("BEGIN");
      await client.query(`
        CREATE TEMP TABLE github_events
          (LIKE public.github_events INCLUDING INDEXES) ON COMMIT DROP
      `);
      await client.query(
        `
          INSERT INTO github_events (
            id, delivery_id, event_name, repository_id,
            repository_full_name, installation_record_id, occurred_at,
            received_at, commit_sha, deployment_id, summary
          )
          SELECT
            n, n::text,
            (ARRAY['workflow_run', 'push', 'deployment'])[1 + n % 3],
            CASE WHEN n % 20 = 0 THEN $1 ELSE '1' END,
            'acme/service', $2, now() - n * interval '5 minutes',
            now(), md5(n::text), n::text,
            jsonb_build_object(
              'runId', n::text,
              'workflowId', n % 50,
              'workflowRunId', n::text
            )
          FROM generate_series(1, 20000) AS n
        `,
        [scenario.repositoryId, scenario.installationId]
      );
      await client.query("ANALYZE pg_temp.github_events");

      const indexed: string[][] = [];

      for (const { text, params } of eventQueries) {
        const { rows } = await client.query<{ "QUERY PLAN": string }>(
          `EXPLAIN ${text}`,
          params
        );

        const lines = rows.map((row) => row["QUERY PLAN"]);
        const conditions = lines
          .filter((line) => line.includes("Index Cond"))
          .join("\n");

        expect(lines.join("\n")).not.toContain("Seq Scan");

        indexed.push(
          ["'workflowId'", "'workflowRunId'", "commit_sha"].filter(
            (column) => conditions.includes(column)
          )
        );
      }

      expect(indexed).toEqual([
        ["'workflowId'"],
        ["'workflowId'"],
        ["'workflowRunId'", "commit_sha"],
        // By deployment ID. No index covers it, so this reads the
        // repository's deployment events through an index on repository.
        [],
        ["commit_sha"]
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it.each([
    { incidentId: 0 },
    { incidentId: 1.5 },
    { workspaceId: " " },
    { windowMs: 0 },
    { windowMs: DAY * MINUTE + 1 }
  ])("rejects invalid input %o", async (overrides) => {
    await expect(
      repository.getForWorkspace({
        incidentId: 1,
        workspaceId: randomUUID(),
        ...overrides
      })
    ).rejects.toThrow();
  });
});
