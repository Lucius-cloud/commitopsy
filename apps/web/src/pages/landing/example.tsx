import { useRef, useState } from "react";

import { Perch } from "../../guide/guide";
import type { Investigation } from "../../api/contracts";
import { Decision } from "../investigation/decision";
import { EvidenceDetails } from "../investigation/details";
import { Folder } from "../../paper/folder";
import { Teeth } from "../../ui/teeth";
import { useArrival } from "../../ui/use-arrival";
import { associatedKeys, buildRows } from "../investigation/model";
import { HEALTH_KEY, Trail, TrailKey } from "../investigation/trail";
import {
  healthFinding,
  timingFinding,
  workflowFinding
} from "../investigation/wording";

const FAILURE = new Date(2026, 10, 13, 16, 52, 11).getTime();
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

type Candidate = Investigation["deploymentDecision"]["candidates"][number];

/** A deployment that passes every check but the one named. */
const candidate = (
  minute: number,
  over: Partial<Candidate>,
  failed?: string
): Candidate => ({
  deploymentId: "9",
  repositoryFullName: REPOSITORY.repositoryFullName,
  environment: "production",
  commitSha: "4f2c9d17be03a5518c6e90d2f4471ab8063de95c",
  createdAt: at(minute - 1.5),
  state: "success",
  reportedAt: at(minute),
  verdict: failed ? "ruled_out" : "fits",
  checks: [
    "environment",
    "github_access",
    "recorded",
    "records_agree",
    "succeeded",
    "in_window",
    "linked"
  ].map((check) => ({
    check,
    outcome: check === failed ? "failed" : "passed"
  })),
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
  deploymentSources: [
    {
      id: 1,
      repositoryFullName: REPOSITORY.repositoryFullName,
      environment: "production",
      productionWorkflowPath: ".github/workflows/deploy.yml",
      createdAt: at(-60 * 24 * 30),
      retiredAt: null,
      provenanceVerified: true
    }
  ],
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
  deploymentDecision: {
    candidates: [
      candidate(-3, {}),
      candidate(
        -2,
        {
          deploymentId: "10",
          environment: "staging",
          commitSha: "b81e0c44f6a2d9730e5c1f88a4d27b6390ce512f"
        },
        "environment"
      ),
      candidate(
        -19,
        {
          deploymentId: "8",
          commitSha: "07d3ac9152be6f84c0a97e1d3358fb2c64e0a7d1"
        },
        "in_window"
      )
    ],
    truncated: false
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

  const section = useRef<HTMLElement>(null);
  const seen = useArrival(section, { rootMargin: "0px 0px -55% 0px" });
  // Someone moving through by keyboard has to see what they are on.
  const [touched, setTouched] = useState(false);
  const open = seen || touched;

  return (
    <section
      id="example"
      aria-labelledby="example-title"
      ref={section}
      onFocus={() => setTouched(true)}
      className="pink-copy scroll-mt-16 overflow-clip"
    >
      <Teeth className="bg-carbon" />
      <div className="mx-auto max-w-7xl px-4 pt-20 pb-24 md:px-8 md:pt-28 md:pb-32">
        <div className="relative lg:w-fit">
          <h2 id="example-title" className="poster text-poster">
            The case file
          </h2>
          <Perch
            says="Pick a line below. I read all of them, so you don’t have to."
            className="absolute -top-6 left-[86%] lg:top-1/2 lg:left-full lg:ml-16"
          />
        </div>
        <p className="mt-4 max-w-xl text-lg text-pretty text-ink-soft">
          The same made-up outage, on the page you get for a real one. Select a
          line to see its evidence.
        </p>

        <div data-theme="light" className="mt-12 text-ink">
          <Folder tab="checkout, Fri 13 Nov" cover={<Cover />} open={open}>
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
            <section
              aria-labelledby="example-decision"
              className="border-t border-line p-5 md:p-8"
            >
              <h3 id="example-decision" className="text-xl font-semibold">
                How it was decided
              </h3>
              <p className="mt-1 mb-6 max-w-2xl text-pretty text-ink-soft">
                Every deployment nearby gets the same checks, including the ones
                that don’t count. Open a tag to see why.
              </p>
              <Decision investigation={EXAMPLE} />
            </section>
          </Folder>
        </div>
      </div>
    </section>
  );
}

const Cover = () => (
  <div className="p-6 md:p-12">
    <p className="poster text-poster">Who broke checkout?</p>
    <p className="mt-6 font-print text-lg">Friday 13 November, 16:52</p>
    <p className="font-hand text-[2.5rem] leading-none">nobody saw anything</p>
    <p className="mt-10 inline-block -rotate-6 rounded-md border-4 border-stamp px-4 py-1.5 text-title font-semibold text-stamp">
      Not established
    </p>
  </div>
);
