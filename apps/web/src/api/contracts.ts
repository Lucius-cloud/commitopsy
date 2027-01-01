import * as z from "zod";

// These describe what the API in apps/api actually returns. Fields the app
// does not use are left out; Zod drops them.

const timestamp = z.iso.datetime();

export const meSchema = z.object({
  user: z.object({
    name: z.string(),
    email: z.string(),
    image: z.string().nullish()
  })
});

export const workspacesSchema = z.object({
  workspaces: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      role: z.enum(["owner", "admin", "member"]),
      isPersonal: z.boolean()
    })
  )
});

const endpoint = z.object({
  id: z.number(),
  name: z.string(),
  url: z.string(),
  intervalSeconds: z.number(),
  enabled: z.boolean()
});

export const endpointsSchema = z.object({ endpoints: z.array(endpoint) });
export const endpointSchema = z.object({ endpoint });

const healthCheck = z.object({
  id: z.number(),
  checkedAt: timestamp,
  outcome: z.enum(["healthy", "unhealthy"]),
  httpStatus: z.number().nullable(),
  latencyMs: z.number(),
  failureCode: z.string().nullable()
});

export const healthHistorySchema = z.object({
  healthChecks: z.array(healthCheck),
  page: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable() })
});

const deploymentSource = z.object({
  id: z.number(),
  repositoryId: z.string(),
  repositoryFullName: z.string(),
  environment: z.string(),
  productionWorkflowId: z.string().nullable(),
  productionWorkflowPath: z.string().nullable(),
  createdAt: timestamp,
  retiredAt: timestamp.nullable()
});

export const deploymentSourcesSchema = z.object({
  deploymentSources: z.array(deploymentSource)
});
export const deploymentSourceSchema = z.object({ deploymentSource });

export const workflowsSchema = z.object({
  workflows: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      path: z.string(),
      state: z.string()
    })
  )
});

export const incidentsSchema = z.object({
  incidents: z.array(
    z.object({
      id: z.number(),
      status: z.enum(["open", "resolved"]),
      startedAt: timestamp,
      recoveredAt: timestamp.nullable(),
      endpoint: z.object({ id: z.number(), name: z.string() })
    })
  ),
  page: z.object({ hasMore: z.boolean(), nextCursor: z.string().nullable() })
});

// Outcomes, reasons and states stay plain strings on purpose. If the API adds
// one, the page describes it generically instead of failing to load.
const linkedDeployment = z.object({
  deploymentId: z.string(),
  basis: z.string(),
  createdAt: timestamp.nullable(),
  environment: z.string().nullable(),
  matchesMappedEnvironment: z.boolean(),
  matchesRunCommit: z.boolean().nullable(),
  sameMappingVersion: z.boolean().nullable()
});

const workflowRun = z.object({
  repositoryId: z.string(),
  repositoryFullName: z.string(),
  workflowName: z.string().nullable(),
  runId: z.string(),
  runAttempt: z.number(),
  startedAt: timestamp,
  completedAt: timestamp.nullable(),
  headSha: z.string().nullable(),
  branch: z.string().nullable(),
  triggeringEvent: z.string().nullable(),
  trigger: z.string(),
  htmlUrl: z.string().nullable(),
  associationExclusion: z.string().nullable(),
  windowOverlap: z.string(),
  stateAtIncident: z.string(),
  conclusionAtIncident: z.string().nullable(),
  latestConclusion: z.string().nullable(),
  conflicts: z.array(z.string()),
  deployments: z.array(linkedDeployment),
  push: z.object({ status: z.string() })
});

/** A deployment near the failure, with the outcome of every check. */
const deploymentCandidate = z.object({
  deploymentId: z.string().nullable(),
  repositoryFullName: z.string(),
  environment: z.string().nullable(),
  commitSha: z.string().nullable(),
  createdAt: timestamp.nullable(),
  state: z.string().nullable(),
  reportedAt: timestamp.nullable(),
  goingOut: z.boolean(),
  verdict: z.string(),
  checks: z.array(z.object({ check: z.string(), outcome: z.string() }))
});

export const investigationSchema = z.object({
  investigation: z.object({
    incident: z.object({
      id: z.number(),
      status: z.enum(["open", "resolved"]),
      startedAt: timestamp,
      detectedAt: timestamp,
      recoveredAt: timestamp.nullable(),
      resolvedAt: timestamp.nullable()
    }),
    endpoint,
    healthChecks: z.array(healthCheck),
    healthCheckEvidence: z.object({
      firstFailureResultId: z.number(),
      confirmingFailureResultId: z.number(),
      firstRecoveryResultId: z.number().nullable(),
      confirmingRecoveryResultId: z.number().nullable()
    }),
    deploymentSources: z.array(
      z.object({
        id: z.number(),
        repositoryFullName: z.string(),
        environment: z.string(),
        productionWorkflowPath: z.string().nullable(),
        createdAt: timestamp,
        retiredAt: timestamp.nullable(),
        provenanceVerified: z.boolean()
      })
    ),
    deploymentStatuses: z.array(
      z.object({
        id: z.number(),
        repositoryId: z.string(),
        repositoryFullName: z.string(),
        deploymentId: z.string().nullable(),
        environment: z.string().nullable(),
        state: z.string().nullable(),
        commitSha: z.string().nullable(),
        occurredAt: timestamp.nullable(),
        deploymentCreatedAt: timestamp.nullable()
      })
    ),
    correlation: z.object({
      outcome: z.string(),
      reason: z.string().optional(),
      deployment: z
        .object({
          deploymentId: z.string(),
          environment: z.string(),
          successfulStatusAt: timestamp
        })
        .optional(),
      deploymentIds: z.array(z.string()).optional()
    }),
    deploymentDecision: z.object({
      candidates: z.array(deploymentCandidate),
      truncated: z.boolean()
    }),
    workflowEvidence: z.object({
      correlationWindowMs: z.number().positive(),
      causation: z.string(),
      association: z.object({
        outcome: z.string(),
        reason: z.string().optional(),
        runId: z.string().optional(),
        runAttempt: z.number().optional(),
        deploymentIds: z.array(z.string()).optional()
      }),
      runs: z.array(workflowRun),
      excluded: z.array(
        z.object({
          evidence: z.string(),
          reason: z.string(),
          eventCount: z.number()
        })
      ),
      truncation: z.object({
        workflowRuns: z.boolean(),
        deployments: z.boolean(),
        pushes: z.boolean()
      })
    }),
    truncation: z.object({
      healthChecks: z.boolean(),
      deploymentStatuses: z.boolean()
    })
  })
});

export const githubCatalogSchema = z.object({
  installations: z.array(
    z.object({
      installationId: z.string(),
      accountLogin: z.string(),
      accountType: z.string(),
      repositorySelection: z.string(),
      status: z.enum(["active", "suspended", "removed"]),
      repositoriesSyncedAt: timestamp.nullable(),
      repositories: z.array(
        z.object({
          repositoryId: z.string(),
          fullName: z.string(),
          visibility: z.string(),
          archived: z.boolean(),
          disabled: z.boolean()
        })
      )
    })
  )
});

export const repositorySyncSchema = z.object({
  repositoryCount: z.number()
});

export const redirectSchema = z.object({ url: z.url() });
export const githubConnectSchema = z.object({ authorizationUrl: z.url() });
export const signOutSchema = z.object({ success: z.boolean() });

export type Me = z.infer<typeof meSchema>["user"];
export type Workspace = z.infer<typeof workspacesSchema>["workspaces"][number];
export type Endpoint = z.infer<typeof endpointsSchema>["endpoints"][number];
export type Investigation = z.infer<
  typeof investigationSchema
>["investigation"];
export type DeploymentCandidate = z.infer<typeof deploymentCandidate>;
export type WorkflowRun = z.infer<typeof workflowRun>;
export type HealthCheck = z.infer<typeof healthCheck>;
export type IncidentPage = z.infer<typeof incidentsSchema>;
export type GithubInstallation = z.infer<
  typeof githubCatalogSchema
>["installations"][number];
export type DeploymentSource = z.infer<typeof deploymentSource>;
export type HealthPage = z.infer<typeof healthHistorySchema>;
