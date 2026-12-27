import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import type { ReactNode } from "react";

import { describeError } from "../api/client";
import type { Endpoint, IncidentPage, Workspace } from "../api/contracts";
import {
  endpointsQuery,
  githubCatalogQuery,
  investigationQuery,
  recentIncidentsQuery
} from "../api/queries";
import { Button, controlClass, primaryClass } from "../ui/button";
import { PageTop, panelClass, rowsClass } from "../ui/page";
import { dateTime, duration } from "../ui/time";
import { ConnectButton } from "./github/connect-button";
import { HealthField } from "./health-field";
import { IncidentRow } from "./incidents";
import { associatedKeys, buildRows, limitRows } from "./investigation/model";
import { Trail, TrailKey } from "./investigation/trail";
import {
  describeChanges,
  describeHealth,
  describeIncidents,
  headline,
  remark,
  type Lane
} from "./overview-model";
import { Signals } from "./overview-signals";

type Incident = IncidentPage["incidents"][number];

const linkClass = "rounded underline underline-offset-4";

export function OverviewPage({ workspace }: { workspace: Workspace }) {
  const endpoints = useQuery(endpointsQuery(workspace.id));
  const github = useQuery(githubCatalogQuery(workspace.id));
  const incidents = useQuery(recentIncidentsQuery(workspace.id));

  const canManage = workspace.role !== "member";
  const changes = github.isSuccess ? describeChanges(github.data) : undefined;
  const health = endpoints.data && describeHealth(endpoints.data);
  const incident = incidents.data && describeIncidents(incidents.data);
  const said = remark(endpoints.data, incident);
  const all = incidents.data?.incidents ?? [];
  const [latest, ...others] = all.filter(({ status }) => status === "open");
  const past = all.filter(({ status }) => status === "resolved").slice(0, 5);

  return (
    <div className="pb-10 md:pb-16">
      <title>{`${workspace.name} – Commitopsy`}</title>
      <PageTop
        drawing={
          // The space is held while loading so nothing moves.
          <div className="h-72">
            {endpoints.data?.length && incidents.data ? (
              <HealthField
                workspaceId={workspace.id}
                endpoints={endpoints.data}
                incidents={all}
              />
            ) : null}
          </div>
        }
      >
        <h1 className="max-w-2xl text-display font-semibold">
          {headline(changes, health, incident)}
        </h1>
        {/* The space is held while loading so nothing below it moves. */}
        <p className="mt-3 min-h-14 max-w-2xl text-lg text-ink-soft sm:min-h-7">
          {said}
        </p>
        {latest ? (
          <OpenIncident
            workspaceId={workspace.id}
            incident={latest}
            endpoint={endpoints.data?.find(
              ({ id }) => id === latest.endpoint.id
            )}
            now={incidents.dataUpdatedAt}
          />
        ) : null}
      </PageTop>

      {latest ? (
        <LeadUp workspaceId={workspace.id} incidentId={String(latest.id)} />
      ) : null}
      {others.length > 0 ? (
        <Panel title="Also failing">
          <ul className="px-5 md:px-6 [&>li:last-child]:border-b-0">
            {others.slice(0, 4).map((item) => (
              <IncidentRow
                key={item.id}
                incident={item}
                workspaceId={workspace.id}
              />
            ))}
          </ul>
          {others.length > 4 ? (
            <p className="px-5 py-4 md:px-6">
              <Link
                to="/w/$workspaceId/incidents"
                params={{ workspaceId: workspace.id }}
                className={linkClass}
              >
                See all incidents
              </Link>
            </p>
          ) : null}
        </Panel>
      ) : null}

      <Panel title="Health" lane={health} query={endpoints}>
        {endpoints.data?.length ? (
          <Signals
            workspaceId={workspace.id}
            endpoints={endpoints.data}
            incidents={all}
            limit={8}
          />
        ) : (
          <p className="px-5 pb-6 md:px-6">
            <Link
              to="/w/$workspaceId/endpoints"
              params={{ workspaceId: workspace.id }}
              className={
                canManage ? `${controlClass} ${primaryClass}` : linkClass
              }
            >
              {canManage ? "Add an endpoint" : "See endpoints"}
            </Link>
          </p>
        )}
      </Panel>

      <div className="grid items-start gap-x-6 lg:grid-cols-[1fr_2fr]">
        <Panel title="Changes" lane={changes} query={github}>
          <div className="px-5 pb-6 md:px-6">
            {github.data?.length === 0 ? (
              canManage ? (
                <ConnectButton workspaceId={workspace.id} />
              ) : (
                <p className="text-ink-soft">
                  Ask a workspace owner or admin to connect GitHub.
                </p>
              )
            ) : github.data ? (
              <Link
                to="/w/$workspaceId/github"
                params={{ workspaceId: workspace.id }}
                className={linkClass}
              >
                See GitHub
              </Link>
            ) : null}
          </div>
        </Panel>

        <Panel title="Incidents" lane={incident} query={incidents}>
          {past.length > 0 ? (
            <ul className={`${rowsClass} px-5 md:px-6`}>
              {past.map((item) => (
                <IncidentRow
                  key={item.id}
                  incident={item}
                  workspaceId={workspace.id}
                />
              ))}
            </ul>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}

/** The newest open incident. */
function OpenIncident({
  workspaceId,
  incident,
  endpoint,
  now
}: {
  workspaceId: string;
  incident: Incident;
  endpoint: Endpoint | undefined;
  now: number;
}) {
  return (
    <section
      aria-labelledby="open-incident"
      className="mt-6 flex flex-wrap items-end justify-between gap-6"
    >
      <div className="min-w-0">
        <h2 className="text-xl font-semibold wrap-anywhere">
          <span id="open-incident">{incident.endpoint.name}</span>{" "}
          <span className="text-fail">
            failing for {duration(now - Date.parse(incident.startedAt))}
          </span>
        </h2>
        <p className="mt-2 text-ink-soft">
          Open since{" "}
          <time dateTime={incident.startedAt}>
            {dateTime(incident.startedAt)}
          </time>
          .{" "}
          {endpoint && !endpoint.enabled
            ? "Its checks are paused, so the incident can’t close."
            : "It closes after two healthy checks in a row."}
        </p>
      </div>
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(incident.id) }}
        className={`${controlClass} ${primaryClass}`}
      >
        Investigate
      </Link>
    </section>
  );
}

/** What was recorded before that incident, found so far. */
function LeadUp({
  workspaceId,
  incidentId
}: {
  workspaceId: string;
  incidentId: string;
}) {
  const query = useQuery(investigationQuery(workspaceId, incidentId));
  const navigate = useNavigate();
  const investigation = query.data;
  if (!investigation) return null;

  const associated = associatedKeys(investigation);
  const rows = buildRows(investigation);

  return (
    <section
      aria-labelledby="lead-up"
      className={`${panelClass} mt-6 px-5 pt-5 pb-6 md:px-6`}
    >
      <h2 id="lead-up" className="mb-4 text-lg font-semibold wrap-anywhere">
        {rows.length > 0
          ? `What happened before ${investigation.endpoint.name} failed`
          : `No workflow runs or deployments were recorded before ${investigation.endpoint.name} failed`}
      </h2>
      <Trail
        investigation={investigation}
        rows={limitRows(rows, associated, 4)}
        associated={associated}
        now={query.dataUpdatedAt}
        onSelect={(evidence) =>
          void navigate({
            to: "/w/$workspaceId/incidents/$incidentId",
            params: { workspaceId, incidentId },
            search: { evidence }
          })
        }
      />
      {rows.length > 0 ? <TrailKey /> : null}
    </section>
  );
}

const MARKS: Record<Lane["state"], string> = {
  recorded: "border-trail",
  failing: "border-fail",
  quiet: "border-line-strong",
  gap: "border-dotted border-line-strong"
};

function Panel({
  title,
  lane,
  query,
  children
}: {
  title: string;
  lane?: Lane | undefined;
  query?: {
    isError: boolean;
    isFetching: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`${panelClass} mt-6`}
    >
      <div className="px-5 pt-5 pb-5 md:px-6">
        <h2 className="flex items-center gap-3 text-lg font-semibold">
          {/* Repeats in line form what the text below says. */}
          {lane ? (
            <span
              aria-hidden
              className={clsx("w-6 border-t-[3px]", MARKS[lane.state])}
            />
          ) : null}
          {title}
        </h2>
        {/* The space is held while loading so nothing below it moves. */}
        {query ? (
          <div className="mt-2 min-h-12">
            {lane ? (
              <>
                <p className="font-medium wrap-anywhere">{lane.title}</p>
                <p className="text-ink-soft">{lane.detail}</p>
              </>
            ) : query.isError ? (
              <div role="alert">
                <p>{describeError(query.error)}</p>
                <Button
                  className="mt-3"
                  pending={query.isFetching}
                  onClick={() => query.refetch()}
                  aria-label={`Try loading ${title.toLowerCase()} again`}
                >
                  Try again
                </Button>
              </div>
            ) : (
              <p className="text-ink-soft">Loading…</p>
            )}
          </div>
        ) : null}
      </div>
      {lane || !query ? children : null}
    </section>
  );
}
