import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";

import { ApiError, describeError } from "../../api/client";
import type { Investigation } from "../../api/contracts";
import { investigationQuery } from "../../api/queries";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Fact, Facts } from "../../ui/facts";
import { MessagePage } from "../../ui/message-page";
import { evidenceStage } from "../../stage/model";
import { Stage } from "../../stage/stage";
import { PageTitle, panelClass, panelInset } from "../../ui/page";
import { dateTime, duration, timeZone } from "../../ui/time";
import { EvidenceDetails } from "./details";
import {
  associatedKeys,
  buildAxis,
  buildConnectors,
  buildRows,
  limitRows,
  sourceAtFailure
} from "./model";
import { HEALTH_KEY, Trail, TrailKey } from "./trail";
import {
  describeExclusion,
  describeGaps,
  healthFinding,
  timingFinding,
  workflowFinding,
  type Finding
} from "./wording";

const SHOWN_ROWS = 8;

export function InvestigationPage({
  workspaceId,
  incidentId,
  evidence,
  onSelect
}: {
  workspaceId: string;
  incidentId: string;
  /** Key of the selected evidence, from the address. */
  evidence: string | undefined;
  onSelect: (key: string) => void;
}) {
  const query = useQuery(investigationQuery(workspaceId, incidentId));

  if (query.data) {
    return (
      <Report
        investigation={query.data}
        loadedAt={query.dataUpdatedAt}
        stale={query.isError}
        workspaceId={workspaceId}
        evidence={evidence}
        onSelect={onSelect}
      />
    );
  }

  if (!query.isError) {
    return (
      <p role="status" className="py-14 text-ink-soft">
        Loading the evidence…
      </p>
    );
  }

  const missing =
    query.error instanceof ApiError &&
    ["incident_not_found", "invalid_incident_id"].includes(query.error.code);

  return missing ? (
    <MessagePage
      standalone={false}
      title="This incident isn’t in this workspace"
      action={
        <Link
          to="/w/$workspaceId/incidents"
          params={{ workspaceId }}
          className={`${controlClass} ${secondaryClass}`}
        >
          See all incidents
        </Link>
      }
    >
      <p>The address may be mistyped, or it belongs to another workspace.</p>
    </MessagePage>
  ) : (
    <MessagePage
      standalone={false}
      title="The investigation couldn’t load"
      action={
        <Button
          variant="primary"
          pending={query.isFetching}
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      }
    >
      <p role="alert">{describeError(query.error)}</p>
    </MessagePage>
  );
}

function Report({
  investigation,
  loadedAt,
  stale,
  workspaceId,
  evidence,
  onSelect
}: {
  investigation: Investigation;
  loadedAt: number;
  stale: boolean;
  workspaceId: string;
  evidence: string | undefined;
  onSelect: (key: string) => void;
}) {
  const { incident, endpoint, workflowEvidence } = investigation;
  const details = useRef<HTMLElement>(null);
  const [showAll, setShowAll] = useState(false);

  const { rows, associated } = useMemo(
    () => ({
      rows: buildRows(investigation),
      associated: associatedKeys(investigation)
    }),
    [investigation]
  );

  const selectedRow =
    rows.find(({ key }) => key === evidence) ??
    (evidence === HEALTH_KEY
      ? undefined
      : rows.find(({ key }) => associated.has(key)));
  const selected = selectedRow?.key ?? HEALTH_KEY;
  const shown = showAll
    ? rows
    : limitRows(rows, new Set([...associated, selected]), SHOWN_ROWS);

  const failing = incident.status === "open";
  const axis = useMemo(
    () => buildAxis(investigation, loadedAt),
    [investigation, loadedAt]
  );
  const model = useMemo(() => {
    // The rows closest to the failure, so none are lost in the distance.
    const near = limitRows(rows, associated, 6);
    return evidenceStage(
      near,
      buildConnectors(near, axis),
      investigation.healthChecks,
      axis,
      incident.status === "open"
    );
  }, [investigation, rows, associated, axis, incident.status]);
  const lasted =
    (incident.recoveredAt ? Date.parse(incident.recoveredAt) : loadedAt) -
    Date.parse(incident.startedAt);
  const title = failing
    ? `${endpoint.name} is failing`
    : `${endpoint.name} failed for ${duration(lasted)}`;

  const findings: Array<[string, Finding]> = [
    ["What failed", healthFinding(investigation)],
    ["Deployments", timingFinding(investigation)],
    ["Workflow runs", workflowFinding(investigation)],
    [
      "Cause",
      {
        strength: "Not established",
        text: "Commitopsy shows what happened and what is linked. It doesn’t decide what caused the failure."
      }
    ]
  ];

  const source = sourceAtFailure(investigation);
  const left = [
    ...describeGaps(investigation),
    ...workflowEvidence.excluded.map(describeExclusion)
  ];

  return (
    <article className="pb-8 md:pb-10">
      <title>{`${title} – Commitopsy`}</title>
      <Stage
        model={model}
        tall
        failureLabel="First failure"
        start={`${duration(workflowEvidence.correlationWindowMs)} before`}
        end={
          failing && !axis.continues
            ? "Now"
            : `${duration(axis.end - axis.failure)} after`
        }
      >
        <Link
          to="/w/$workspaceId/incidents"
          params={{ workspaceId }}
          className="inline-block rounded py-2 text-ink-soft underline underline-offset-4 hover:text-ink"
        >
          All incidents
        </Link>
        <header className="mt-2">
          <PageTitle>{title}</PageTitle>
          <p className="mt-3 text-ink-soft wrap-anywhere">
            {failing ? "Since" : "Started"} {dateTime(incident.startedAt)}
            {failing ? `, ${duration(lasted)} so far` : null}. Times are in{" "}
            {timeZone()}.
          </p>
          <p className="mt-1 font-mono text-sm text-ink-soft wrap-anywhere">
            {endpoint.url}
          </p>
          {stale ? (
            <p role="alert" className="mt-4">
              This page couldn’t refresh, so newer evidence may be missing.
            </p>
          ) : null}
        </header>
      </Stage>

      <dl
        className={`${panelClass} ${panelInset} mt-6 grid gap-x-8 gap-y-6 py-6 sm:grid-cols-2 lg:grid-cols-4`}
      >
        {findings.map(([name, finding]) => (
          <div key={name}>
            <dt className="text-sm text-ink-soft">{name}</dt>
            <dd>
              <p className="text-lg font-semibold">{finding.strength}</p>
              <p className="mt-1 text-ink-soft">{finding.text}</p>
            </dd>
          </div>
        ))}
      </dl>

      <div className={`${panelClass} mt-6`}>
        <section aria-labelledby="trail-title" className={`${panelInset} py-6`}>
          <h2 id="trail-title" className="text-lg font-semibold">
            The trail
          </h2>
          <p className="mt-1 mb-6 max-w-2xl text-ink-soft">
            The {duration(workflowEvidence.correlationWindowMs)} before the first
            failure, and what followed. Select a line to see its evidence.
          </p>
          <Trail
            investigation={investigation}
            rows={shown}
            associated={associated}
            now={loadedAt}
            selected={selected}
            onSelect={(key) => {
              onSelect(key);
              details.current?.scrollIntoView?.({ block: "nearest" });
            }}
          />
          {rows.length === 0 ? (
            <p className="mt-4">
              No workflow runs or deployments were recorded for this period.
            </p>
          ) : (
            <TrailKey />
          )}
          {shown.length < rows.length ? (
            <Button className="mt-4" onClick={() => setShowAll(true)}>
              Show {rows.length - shown.length} earlier
            </Button>
          ) : null}
        </section>

        <section
          id="evidence-details"
          ref={details}
          aria-label="Selected evidence"
          className={`${panelInset} scroll-my-4 border-t border-line py-6`}
        >
          <EvidenceDetails
            key={selected}
            row={selectedRow ?? null}
            investigation={investigation}
          />
        </section>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="gaps-title"
          className={`${panelClass} ${panelInset} py-6`}
        >
          <h2 id="gaps-title" className="text-lg font-semibold">
            What isn’t used here
          </h2>
          {left.length === 0 ? (
            <p className="mt-2 text-ink-soft">
              Nothing recorded for this period was left out.
            </p>
          ) : (
            <ul className="mt-2 list-disc space-y-2 pl-5">
              {left.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </section>

        <section
          aria-labelledby="source-title"
          className={`${panelClass} ${panelInset} py-6`}
        >
          <h2 id="source-title" className="text-lg font-semibold">
            Where changes were read from
          </h2>
          {source ? (
            <Facts narrow>
              <Fact name="Repository">{source.repositoryFullName}</Fact>
              <Fact name="Environment">{source.environment}</Fact>
              <Fact name="Production workflow">
                {source.productionWorkflowPath ?? "Not chosen"}
              </Fact>
              <Fact name="GitHub access">
                {source.provenanceVerified ? "Verified" : "Not verified"}
              </Fact>
            </Facts>
          ) : (
            <p className="mt-2 text-ink-soft">
              This endpoint had no deployment source when the failure began.
            </p>
          )}
          <Link
            to="/w/$workspaceId/endpoints/$endpointId"
            params={{ workspaceId, endpointId: String(endpoint.id) }}
            className="mt-4 inline-block rounded py-2 underline underline-offset-4"
          >
            See this endpoint
          </Link>
        </section>
      </div>
    </article>
  );
}
