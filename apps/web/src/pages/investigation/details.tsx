import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { Investigation } from "../../api/contracts";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Fact, Facts } from "../../ui/facts";
import { HealthTable } from "../health-table";
import { Suspect } from "../../ui/suspect";
import { clock, dateTime, duration } from "../../ui/time";
import { speakingTime, Words } from "../../ui/words";
import {
  associatedKeys,
  healthRoles,
  type DeploymentRow,
  type EvidenceRow,
  type RunRow
} from "./model";
import {
  describeBasis,
  describePush,
  describeRunNote,
  describeRunState,
  describeTrigger,
  statement
} from "./wording";

export function EvidenceDetails({
  row,
  investigation
}: {
  /** Null shows the health checks. */
  row: EvidenceRow | null;
  investigation: Investigation;
}) {
  const says = statement(row, investigation.incident.startedAt);

  return (
    <>
      <div className="mb-8 flex items-center gap-5">
        <span className="w-16 shrink-0 overflow-clip border-b-2 border-ink-soft">
          <Suspect
            kind={row?.kind ?? "health"}
            linked={row !== null && associatedKeys(investigation).has(row.key)}
            talking={speakingTime(says)}
            className={row ? "h-18 w-full" : "size-16"}
          />
        </span>
        <p className="max-w-xl font-hand text-[2.125rem] leading-[1.05] text-balance">
          <Words>{`“${says}”`}</Words>
        </p>
      </div>
      {row === null ? (
        <HealthDetails investigation={investigation} />
      ) : row.kind === "run" ? (
        <RunDetails row={row} />
      ) : (
        <DeploymentDetails row={row} />
      )}
    </>
  );
}

function RunDetails({ row: { run, start, end } }: { row: RunRow }) {
  const notes = [
    ...(run.associationExclusion ? [run.associationExclusion] : []),
    ...run.conflicts
  ];
  // The address comes from a webhook, so only a web address becomes a link.
  const url = run.htmlUrl?.startsWith("https://") ? run.htmlUrl : null;

  return (
    <>
      <Heading>{run.workflowName ?? "Workflow run"}</Heading>
      <Notes notes={notes.map(describeRunNote)} />
      <Facts beside>
        <Fact name="Repository">{run.repositoryFullName}</Fact>
        <Fact name="Started">{dateTime(start)}</Fact>
        <Fact name="Took">
          {end === null ? "Its end wasn’t recorded" : duration(end - start)}
        </Fact>
        <Fact name="When the failure began">
          {describeRunState(run.stateAtIncident, run.conclusionAtIncident)}
        </Fact>
        <Fact name="Started by">
          {describeTrigger(run.trigger, run.triggeringEvent)}
        </Fact>
        <Fact name="Commit">
          <Sha value={run.headSha} />
          {run.branch ? ` on ${run.branch}` : null}
        </Fact>
        <Fact name="Push">{describePush(run.push.status)}</Fact>
        <Fact name="Attempt">{run.runAttempt}</Fact>
      </Facts>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={`${controlClass} ${secondaryClass} mt-6`}
        >
          Open run on GitHub
          <ExternalLink aria-hidden size={16} />
          <span className="sr-only">(new tab)</span>
        </a>
      ) : null}
    </>
  );
}

function DeploymentDetails({ row }: { row: DeploymentRow }) {
  return (
    <>
      <Heading>
        {row.environment ? `Deployment to ${row.environment}` : "Deployment"}
      </Heading>
      <Facts beside>
        <Fact name="Repository">{row.repositoryFullName}</Fact>
        <Fact name="Created">
          {row.createdAt ? dateTime(row.createdAt) : "Not recorded"}
        </Fact>
        <Fact name="Commit">
          <Sha value={row.commitSha} />
        </Fact>
        <Fact name="Link to a run">
          {row.links.length === 0
            ? "None recorded"
            : row.links.map(({ runKey, detail }) => (
                <span key={runKey} className="block">
                  {describeBasis(detail.basis)}
                  {detail.matchesRunCommit === false
                    ? ", but the commits differ"
                    : null}
                </span>
              ))}
        </Fact>
        {row.links.some(({ detail }) => !detail.matchesMappedEnvironment) ? (
          <Fact name="Environment">Not the one this endpoint is linked to</Fact>
        ) : null}
      </Facts>
      {row.statuses.length > 0 ? (
        <>
          <h3 className="mt-8 font-semibold">Reported by GitHub</h3>
          <ol className="mt-2">
            {row.statuses
              .toSorted((left, right) =>
                (left.occurredAt ?? "").localeCompare(right.occurredAt ?? "")
              )
              .map((status) => (
                <li key={status.id} className="flex gap-4 py-1">
                  <span className="w-28 shrink-0 text-ink-soft">
                    {status.occurredAt ? clock(status.occurredAt) : "No time"}
                  </span>
                  <span className="first-letter:uppercase">
                    {(status.state ?? "No state").replaceAll("_", " ")}
                  </span>
                </li>
              ))}
          </ol>
        </>
      ) : null}
    </>
  );
}

const SHOWN_CHECKS = 12;

function HealthDetails({ investigation }: { investigation: Investigation }) {
  const [showAll, setShowAll] = useState(false);
  const roles = healthRoles(investigation);
  const checks = investigation.healthChecks.toSorted(
    (left, right) => Date.parse(left.checkedAt) - Date.parse(right.checkedAt)
  );
  const firstFailure = checks.findIndex(
    ({ id }) => id === investigation.healthCheckEvidence.firstFailureResultId
  );
  const from = Math.max(0, firstFailure - 4);
  const shown = showAll
    ? checks
    : checks.filter(
        ({ id }, index) =>
          roles.has(id) || (index >= from && index < from + SHOWN_CHECKS)
      );

  return (
    <>
      <Heading>Health checks</Heading>
      <p className="-mt-3 text-ink-soft">
        {investigation.endpoint.enabled
          ? `Checked every ${duration(investigation.endpoint.intervalSeconds * 1000)}.`
          : "Checks are paused now."}
      </p>
      <div className="mt-4">
        <HealthTable checks={shown} roles={roles} />
      </div>
      {shown.length < checks.length ? (
        <Button className="mt-4" onClick={() => setShowAll(true)}>
          Show all {checks.length.toLocaleString()} checks
        </Button>
      ) : null}
    </>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="mb-4 text-lg font-semibold wrap-anywhere">{children}</h2>
);

function Notes({ notes }: { notes: string[] }) {
  return notes.length === 0 ? null : (
    <ul className="mb-6 space-y-1">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

const Sha = ({ value }: { value: string | null }) =>
  value ? (
    <code title={value} className="font-mono">
      {value.slice(0, 7)}
    </code>
  ) : (
    "Not recorded"
  );
