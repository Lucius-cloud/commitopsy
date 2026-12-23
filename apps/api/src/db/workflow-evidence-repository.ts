import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  endpointDeploymentSources,
  githubAppInstallations,
  githubEvents,
  incidents,
  monitoredEndpoints
} from "./schema.js";

import {
  DEFAULT_CORRELATION_WINDOW_MS,
  MAX_CORRELATION_WINDOW_MS
} from "../incidents/correlate-incident.js";

import {
  correlateWorkflowEvidence,
  MAX_UNCONFIRMED_RUN_LOOKBACK_MS,
  normalizeGithubNumericId,
  type DeploymentEventForCorrelation,
  type WorkflowEvidenceResult,
  type WorkflowRunEventForCorrelation
} from "../incidents/correlate-workflow-evidence.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface GetWorkflowEvidenceInput {
  incidentId: number;
  workspaceId: string;
  windowMs?: number;
}

/** Maximum number of events loaded for each evidence type. */
export interface WorkflowEvidenceLimits {
  workflowRunEvents: number;
  deploymentEvents: number;
  pushEvents: number;
}

const DEFAULT_LIMITS: WorkflowEvidenceLimits = {
  workflowRunEvents: 500,
  deploymentEvents: 500,
  pushEvents: 500
};

/**
 * GitHub cancels a workflow run after 35 days, so an attempt that had
 * started by the incident cannot complete later than this.
 */
const MAX_WORKFLOW_RUN_DURATION_MS = 35 * 24 * 60 * 60 * 1000;

// -----------------------------------------------------------------------------
// Persisted summary fields
//
// The filters below must keep the same expressions as the matching indexes in
// schema.ts, or PostgreSQL cannot use those indexes.
// -----------------------------------------------------------------------------

const summaryWorkflowId =
  sql<string | null>`${githubEvents.summary} ->> 'workflowId'`;

const summaryRunId =
  sql<string | null>`${githubEvents.summary} ->> 'runId'`;

const summaryWorkflowRunId =
  sql<string | null>`${githubEvents.summary} ->> 'workflowRunId'`;

// Normalized timestamps are fixed-width UTC ISO strings, so byte order is
// time order. Comparing text avoids failing on a malformed value.
const summaryRunStartedAt =
  sql<string | null>`(${githubEvents.summary} ->> 'runStartedAt') COLLATE "C"`;

type Summary = Record<string, unknown>;

function readText(summary: Summary, key: string): string | null {
  const value = summary[key];

  return typeof value === "string" && value.length > 0
    ? value
    : null;
}

function readNumber(summary: Summary, key: string): number | null {
  const value = summary[key];

  return typeof value === "number" ? value : null;
}

function readDate(summary: Summary, key: string): Date | null {
  const text = readText(summary, key);
  const date = text === null ? null : new Date(text);

  return date !== null && Number.isFinite(date.getTime())
    ? date
    : null;
}

function uniqueText(values: Array<string | null>): string[] {
  return [
    ...new Set(
      values.filter((value): value is string => value !== null)
    )
  ];
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

const eventColumns = {
  id: githubEvents.id,
  installationRecordId: githubEvents.installationRecordId,
  repositoryId: githubEvents.repositoryId,
  repositoryFullName: githubEvents.repositoryFullName,
  action: githubEvents.action,
  commitSha: githubEvents.commitSha,
  deploymentId: githubEvents.deploymentId,
  deploymentEnvironment: githubEvents.deploymentEnvironment,
  summary: githubEvents.summary
};

type EventRow = Pick<
  typeof githubEvents.$inferSelect,
  keyof typeof eventColumns
>;

function toWorkflowRunEvent(
  row: EventRow
): WorkflowRunEventForCorrelation {
  const { summary } = row;

  return {
    id: row.id,
    installationRecordId: row.installationRecordId,
    repositoryId: row.repositoryId,
    repositoryFullName: row.repositoryFullName,
    runId: readText(summary, "runId"),
    runAttempt: readNumber(summary, "runAttempt"),
    workflowId:
      readNumber(summary, "workflowId") ??
      readText(summary, "workflowId"),
    workflowName: readText(summary, "workflowName"),
    action: row.action,
    status: readText(summary, "status"),
    conclusion: readText(summary, "conclusion"),
    runStartedAt: readDate(summary, "runStartedAt"),
    runUpdatedAt: readDate(summary, "runUpdatedAt"),
    headSha: row.commitSha,
    branch: readText(summary, "branch"),
    triggeringEvent: readText(summary, "triggeringEvent"),
    htmlUrl: readText(summary, "htmlUrl")
  };
}

function toDeploymentEvent(
  row: EventRow
): DeploymentEventForCorrelation {
  return {
    id: row.id,
    installationRecordId: row.installationRecordId,
    repositoryId: row.repositoryId,
    deploymentId: row.deploymentId,
    deploymentCreatedAt: readDate(
      row.summary,
      "deploymentCreatedAt"
    ),
    environment: row.deploymentEnvironment,
    commitSha: row.commitSha,
    workflowRunId: readText(row.summary, "workflowRunId"),
    workflowRunAttempt: readNumber(
      row.summary,
      "workflowRunAttempt"
    )
  };
}

/**
 * Loads persisted production workflow evidence for an incident and evaluates
 * it with the pure rules engine.
 *
 * Workspace isolation:
 * - The incident is joined to its endpoint, whose workspace must match.
 * - A mapping's installation counts as provenance only when that
 *   installation belongs to the same workspace.
 * - Events are loaded only for those installations, or with no recorded
 *   installation. The latter are counted and never used as evidence.
 *
 * Query bounds:
 * - Run events are limited to configured workflows and to the period in
 *   which an attempt relevant to the incident can have reported.
 * - The other events of those runs are then loaded over a wider period.
 *   Events naming a workflow that was never configured are not, because a
 *   GitHub run belongs to one workflow.
 * - Deployments and pushes are loaded only for runs found relevant.
 * - Every query is limited, and reaching a limit prevents a definite result.
 *
 * All queries read one snapshot. Nothing is modified.
 */
export class DrizzleWorkflowEvidenceRepository {
  private readonly limits: WorkflowEvidenceLimits;

  constructor(
    private readonly db: NodePgDatabase<typeof schema>,
    limits: Partial<WorkflowEvidenceLimits> = {}
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  /**
   * Returns null when the incident does not exist in the workspace.
   */
  async getForWorkspace(
    input: GetWorkflowEvidenceInput
  ): Promise<WorkflowEvidenceResult | null> {
    const {
      incidentId,
      workspaceId,
      windowMs = DEFAULT_CORRELATION_WINDOW_MS
    } = input;

    if (
      !Number.isSafeInteger(incidentId) ||
      incidentId <= 0
    ) {
      throw new RangeError(
        "incidentId must be a positive safe integer"
      );
    }

    if (
      typeof workspaceId !== "string" ||
      workspaceId.trim().length === 0
    ) {
      throw new TypeError(
        "workspaceId must be a non-empty string"
      );
    }

    if (
      !Number.isSafeInteger(windowMs) ||
      windowMs <= 0 ||
      windowMs > MAX_CORRELATION_WINDOW_MS
    ) {
      throw new RangeError(
        "Correlation window must be between 1 millisecond and 24 hours"
      );
    }

    return this.db.transaction(
      async (tx) => {
        // ---------------------------------------------------------------------
        // 1. Load the incident under workspace ownership
        // ---------------------------------------------------------------------

        const [incident] = await tx
          .select({
            id: incidents.id,
            endpointId: incidents.endpointId,
            startedAt: incidents.startedAt
          })
          .from(incidents)
          .innerJoin(
            monitoredEndpoints,
            eq(incidents.endpointId, monitoredEndpoints.id)
          )
          .where(
            and(
              eq(incidents.id, incidentId),
              eq(monitoredEndpoints.workspaceId, workspaceId)
            )
          )
          .limit(1);

        if (!incident) {
          return null;
        }

        // ---------------------------------------------------------------------
        // 2. Load the endpoint's complete mapping history
        //
        // The installation ID comes from the workspace-scoped join, so it is
        // NULL for legacy mappings and for any foreign installation.
        // ---------------------------------------------------------------------

        const mappings = await tx
          .select({
            id: endpointDeploymentSources.id,
            endpointId: endpointDeploymentSources.endpointId,
            installationRecordId: githubAppInstallations.id,
            repositoryId: endpointDeploymentSources.repositoryId,
            repositoryFullName:
              endpointDeploymentSources.repositoryFullName,
            environment: endpointDeploymentSources.environment,
            productionWorkflowId:
              endpointDeploymentSources.productionWorkflowId,
            createdAt: endpointDeploymentSources.createdAt,
            retiredAt: endpointDeploymentSources.retiredAt
          })
          .from(endpointDeploymentSources)
          .leftJoin(
            githubAppInstallations,
            and(
              eq(
                githubAppInstallations.id,
                endpointDeploymentSources.installationRecordId
              ),
              eq(githubAppInstallations.workspaceId, workspaceId)
            )
          )
          .where(
            eq(
              endpointDeploymentSources.endpointId,
              incident.endpointId
            )
          )
          .orderBy(
            asc(endpointDeploymentSources.createdAt),
            asc(endpointDeploymentSources.id)
          );

        const evidence = {
          incident,
          mappings,
          windowMs,
          workflowRunEvents: [],
          deploymentEvents: [],
          pushEvents: []
        };

        const verifiedMappings = mappings.filter(
          (mapping) => mapping.installationRecordId !== null
        );

        const installationIds = uniqueText(
          verifiedMappings.map(
            (mapping) => mapping.installationRecordId
          )
        );

        const repositoryIds = uniqueText(
          verifiedMappings.map((mapping) => mapping.repositoryId)
        );

        const workflowIds = uniqueText(
          verifiedMappings.map((mapping) =>
            normalizeGithubNumericId(mapping.productionWorkflowId)
          )
        );

        // The engine reports which configuration is missing.
        if (workflowIds.length === 0) {
          return correlateWorkflowEvidence(evidence);
        }

        const fromMappedSource = and(
          inArray(githubEvents.repositoryId, repositoryIds),
          or(
            inArray(
              githubEvents.installationRecordId,
              installationIds
            ),
            isNull(githubEvents.installationRecordId)
          )
        );

        // ---------------------------------------------------------------------
        // 3. Load run events that could describe a relevant attempt
        //
        // For a completed event, occurredAt is the completion. For any other
        // it is the start. The upper bound therefore reaches past the
        // incident, to find completions of runs that were active during it.
        // ---------------------------------------------------------------------

        const incidentTime = incident.startedAt.getTime();

        const earliest = new Date(
          incidentTime - windowMs - MAX_UNCONFIRMED_RUN_LOOKBACK_MS
        );

        const latest = new Date(
          incidentTime + MAX_WORKFLOW_RUN_DURATION_MS
        );

        // Each combination is written out in full. PostgreSQL can then
        // answer every branch from the workflow-run index, which it cannot
        // do for two separate OR conditions.
        const configuredRunEventsSince = (from: Date) => {
          const workflowConditions = [
            inArray(summaryWorkflowId, workflowIds),
            isNull(summaryWorkflowId)
          ];

          const timeConditions = [
            and(
              gte(githubEvents.occurredAt, from),
              lte(githubEvents.occurredAt, latest)
            ),
            isNull(githubEvents.occurredAt)
          ];

          return and(
            eq(githubEvents.eventName, "workflow_run"),
            fromMappedSource,
            or(
              ...workflowConditions.flatMap((workflow) =>
                timeConditions.map((time) => and(workflow, time))
              )
            )
          );
        };

        const runLimit = this.limits.workflowRunEvents;

        const candidateRows = await tx
          .select(eventColumns)
          .from(githubEvents)
          .where(
            and(
              configuredRunEventsSince(earliest),
              or(
                lte(
                  summaryRunStartedAt,
                  incident.startedAt.toISOString()
                ),
                isNull(summaryRunStartedAt)
              )
            )
          )
          .orderBy(
            sql`${githubEvents.occurredAt} DESC NULLS LAST`,
            desc(githubEvents.id)
          )
          .limit(runLimit + 1);

        // Load those runs' other events for the configured workflows, so
        // that contradictory evidence outside the candidate period is found.
        const candidateRunIds = uniqueText(
          candidateRows.map((row) => readText(row.summary, "runId"))
        );

        const runRows =
          candidateRunIds.length === 0
            ? []
            : await tx
                .select(eventColumns)
                .from(githubEvents)
                .where(
                  and(
                    configuredRunEventsSince(
                      new Date(
                        earliest.getTime() -
                          MAX_WORKFLOW_RUN_DURATION_MS
                      )
                    ),
                    inArray(summaryRunId, candidateRunIds)
                  )
                )
                .orderBy(desc(githubEvents.id))
                .limit(runLimit + 1);

        const workflowRunEvents = [
          ...new Map(
            [...candidateRows, ...runRows].map((row) => [row.id, row])
          ).values()
        ].map(toWorkflowRunEvent);

        const runsTruncated =
          candidateRows.length > runLimit ||
          runRows.length > runLimit;

        // Links cannot change which runs are relevant, so evaluate the runs
        // first and load linked evidence only for those.
        const runResult = correlateWorkflowEvidence({
          ...evidence,
          workflowRunEvents,
          truncation: { workflowRuns: runsTruncated }
        });

        if (runResult.runs.length === 0) {
          return runResult;
        }

        const runIds = uniqueText(
          runResult.runs.map((run) => run.runId)
        );

        const commitShas = uniqueText(
          runResult.runs.map((run) => run.headSha)
        );

        // ---------------------------------------------------------------------
        // 4. Load deployments that name a run or share its commit
        // ---------------------------------------------------------------------

        const deploymentLimit = this.limits.deploymentEvents;

        const deploymentRows = await tx
          .select(eventColumns)
          .from(githubEvents)
          .where(
            and(
              inArray(githubEvents.eventName, [
                "deployment",
                "deployment_status"
              ]),
              fromMappedSource,
              or(
                inArray(summaryWorkflowRunId, runIds),
                inArray(githubEvents.commitSha, commitShas)
              )
            )
          )
          .orderBy(desc(githubEvents.id))
          .limit(deploymentLimit + 1);

        // Load every other event of those deployments. One may name a
        // different run or commit, which the engine must see.
        const deploymentIds = uniqueText(
          deploymentRows.map((row) => row.deploymentId)
        );

        const siblingRows =
          deploymentIds.length === 0
            ? []
            : await tx
                .select(eventColumns)
                .from(githubEvents)
                .where(
                  and(
                    inArray(githubEvents.eventName, [
                      "deployment",
                      "deployment_status"
                    ]),
                    fromMappedSource,
                    inArray(githubEvents.deploymentId, deploymentIds)
                  )
                )
                .orderBy(desc(githubEvents.id))
                .limit(deploymentLimit + 1);

        const deploymentsById = new Map(
          [...deploymentRows, ...siblingRows].map((row) => [
            row.id,
            row
          ])
        );

        // ---------------------------------------------------------------------
        // 5. Load pushes of the runs' exact commits
        // ---------------------------------------------------------------------

        const pushRows =
          commitShas.length === 0
            ? []
            : await tx
                .select({
                  id: githubEvents.id,
                  installationRecordId:
                    githubEvents.installationRecordId,
                  repositoryId: githubEvents.repositoryId,
                  commitSha: githubEvents.commitSha,
                  summary: githubEvents.summary
                })
                .from(githubEvents)
                .where(
                  and(
                    eq(githubEvents.eventName, "push"),
                    fromMappedSource,
                    inArray(githubEvents.commitSha, commitShas)
                  )
                )
                .orderBy(desc(githubEvents.id))
                .limit(this.limits.pushEvents + 1);

        // ---------------------------------------------------------------------
        // 6. Evaluate the complete evidence
        // ---------------------------------------------------------------------

        return correlateWorkflowEvidence({
          ...evidence,
          workflowRunEvents,
          deploymentEvents: [...deploymentsById.values()].map(
            toDeploymentEvent
          ),
          pushEvents: pushRows
            .slice(0, this.limits.pushEvents)
            .map(({ summary, ...row }) => ({
              ...row,
              ref: readText(summary, "ref")
            })),
          truncation: {
            workflowRuns: runsTruncated,
            deployments:
              deploymentRows.length > deploymentLimit ||
              siblingRows.length > deploymentLimit,
            pushes: pushRows.length > this.limits.pushEvents
          }
        });
      },
      {
        isolationLevel: "repeatable read",
        accessMode: "read only"
      }
    );
  }
}
