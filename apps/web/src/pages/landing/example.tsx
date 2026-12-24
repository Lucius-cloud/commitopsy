import { useState } from "react";

import type { Investigation } from "../../api/contracts";
import { EvidenceDetails } from "../investigation/details";
import { associatedKeys, buildRows } from "../investigation/model";
import { HEALTH_KEY, Trail, TrailKey } from "../investigation/trail";
import {
  healthFinding,
  timingFinding,
  workflowFinding
} from "../investigation/wording";

const FAILURE = new Date(2026, 10, 17, 14, 2, 11).getTime();
const at = (minutes: number) =>
  new Date(FAILURE + minutes * 60_000).toISOString();

const REPOSITORY = { repositoryId: "1", repositoryFullName: "acme/checkout" };

const run = (
  over: Partial<Investigation["workflowEvidence"]["runs"][number]>
): Investigation["workflowEvidence"]["runs"][number] => ({
  ...REPOSITORY,
  workflowName: "Deploy",
  runId: "2",
  runAttempt: 1,
  startedAt: at(-8.5),
  completedAt: at(-2.6),
  headSha: "4f2c9d17be03a5518c6e90d2f4471ab8063de95c",
  branch: "main",
  triggeringEvent: "push",
  trigger: "push",
  htmlUrl: null,
  associationExclusion: null,
  windowOverlap: "confirmed",
  stateAtIncident: "completed",
  conclusionAtIncident: "success",
  latestConclusion: "success",
  conflicts: [],
  deployments: [],
  push: { status: "triggering_push" },
  ...over
});

/** Made up, and labelled so on the page. The components are the real ones. */
const EXAMPLE: Investigation = {
  incident: {
    id: 1,
    status: "resolved",
    startedAt: at(0),
    detectedAt: at(1),
    recoveredAt: at(9),
    resolvedAt: at(10)
  },
  endpoint: {
    id: 1,
    name: "Checkout",
    url: "https://checkout.example.com/health",
    intervalSeconds: 60,
    enabled: true
  },
  healthChecks: Array.from({ length: 26 }, (_, index) => {
    const minute = index - 15;
    const healthy = minute < 0 || minute >= 9;
    return {
      id: index + 1,
      checkedAt: at(minute),
      outcome: healthy ? "healthy" : "unhealthy",
      httpStatus: healthy ? 200 : 503,
      latencyMs: 70 + ((index * 37) % 60),
      failureCode: healthy ? null : "http_error"
    };
  }),
  healthCheckEvidence: {
    firstFailureResultId: 16,
    confirmingFailureResultId: 17,
    firstRecoveryResultId: 25,
    confirmingRecoveryResultId: 26
  },
  deploymentSources: [],
  deploymentStatuses: [
    {
      id: 1,
      ...REPOSITORY,
      deploymentId: "9",
      environment: "production",
      state: "success",
      commitSha: "4f2c9d17be03a5518c6e90d2f4471ab8063de95c",
      occurredAt: at(-3),
      deploymentCreatedAt: at(-4.5)
    }
  ],
  correlation: {
    outcome: "associated",
    deployment: {
      deploymentId: "9",
      environment: "production",
      successfulStatusAt: at(-3)
    }
  },
  workflowEvidence: {
    correlationWindowMs: 900_000,
    causation: "not_established",
    association: {
      outcome: "deployment_linked",
      runId: "2",
      runAttempt: 1,
      deploymentIds: ["9"]
    },
    runs: [
      run({
        workflowName: "Tests",
        runId: "3",
        startedAt: at(-13),
        completedAt: at(-9)
      }),
      run({
        deployments: [
          {
            deploymentId: "9",
            basis: "workflow_run_id",
            createdAt: at(-4.5),
            environment: "production",
            matchesMappedEnvironment: true,
            matchesRunCommit: true,
            sameMappingVersion: true
          }
        ]
      })
    ],
    excluded: [],
    truncation: { workflowRuns: false, deployments: false, pushes: false }
  },
  truncation: { healthChecks: false, deploymentStatuses: false }
};

const ROWS = buildRows(EXAMPLE);
const ASSOCIATED = associatedKeys(EXAMPLE);
const FINDINGS = [
  { name: "What failed", ...healthFinding(EXAMPLE) },
  { name: "Deployments", ...timingFinding(EXAMPLE) },
  { name: "Workflow runs", ...workflowFinding(EXAMPLE) }
];

export function Example() {
  const [selected, setSelected] = useState(
    ROWS.find(({ key }) => ASSOCIATED.has(key))?.key ?? HEALTH_KEY
  );

  return (
    <section
      id="example"
      aria-labelledby="example-title"
      className="relative mx-auto max-w-7xl px-4 pt-24 md:px-8 md:pt-32"
    >
      <h2
        id="example-title"
        className="mx-auto max-w-4xl text-center text-display font-bold tracking-tight"
      >
        Fifteen minutes before the failure, on one line
      </h2>
      <p className="mx-auto mt-5 max-w-xl text-center text-lg text-ink-soft">
        This is the investigation you get, shown with an example incident.
        Select a line to see its evidence.
      </p>

      <div className="mt-12 overflow-hidden rounded-2xl border border-line bg-raised shadow-stage [--trail-ground:var(--raised)] md:mt-16">
        <dl className="grid gap-x-8 gap-y-6 p-5 md:grid-cols-3 md:p-8">
          {FINDINGS.map(({ name, strength, text }) => (
            <div key={name}>
              <dt className="text-sm text-ink-soft">{name}</dt>
              <dd>
                <p className="text-lg font-semibold">{strength}</p>
                <p className="mt-1 text-ink-soft">{text}</p>
              </dd>
            </div>
          ))}
        </dl>
        <div className="px-3 pb-6 md:px-8">
          <Trail
            investigation={EXAMPLE}
            rows={ROWS}
            associated={ASSOCIATED}
            now={FAILURE}
            selected={selected}
            onSelect={setSelected}
          />
          <TrailKey />
        </div>
        <section
          id="evidence-details"
          aria-label="Selected evidence"
          className="border-t border-line p-5 md:p-8"
        >
          <EvidenceDetails
            key={selected}
            row={ROWS.find(({ key }) => key === selected) ?? null}
            investigation={EXAMPLE}
          />
        </section>
      </div>
    </section>
  );
}
