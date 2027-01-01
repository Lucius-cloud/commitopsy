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
import {
  Button,
  controlClass,
  primaryClass,
  secondaryClass
} from "../ui/button";
import { panelClass, Section } from "../ui/page";
import { Quips } from "../ui/quips";
import { dateTime, duration } from "../ui/time";
import { Words } from "../ui/words";
import { FirstSteps, useFirstSteps } from "./first-steps";
import { billsClass, IncidentRow } from "./incidents";
import { associatedKeys, buildRows, limitRows } from "./investigation/model";
import { Trail, TrailKey } from "./investigation/trail";
import {
  describeChanges,
  describeHealth,
  describeIncidents,
  headline,
  remarks,
  type Lane
} from "./overview-model";
import { Signals } from "./overview-signals";
import { Perch } from "../guide/guide";
import { WorkspaceLandscape } from "./workspace-landscape";

type Incident = IncidentPage["incidents"][number];

const linkClass = "rounded underline underline-offset-4";

export function OverviewPage({ workspace }: { workspace: Workspace }) {
  const endpoints = useQuery(endpointsQuery(workspace.id));
  const github = useQuery(githubCatalogQuery(workspace.id));
  const incidents = useQuery(recentIncidentsQuery(workspace.id));

  const canManage = workspace.role !== "member";
  const progress = useFirstSteps(workspace, endpoints.data, github.data);
  const changes = github.isSuccess ? describeChanges(github.data) : undefined;
  const health = endpoints.data && describeHealth(endpoints.data);
  const incident = incidents.data && describeIncidents(incidents.data);
  const said = remarks(endpoints.data, incident);
  const title = headline(changes, health, incident);
  const all = incidents.data?.incidents ?? [];
  const [latest, ...others] = all.filter(({ status }) => status === "open");
  const past = all.filter(({ status }) => status === "resolved").slice(0, 5);

  return (
    <div className="pb-10 md:pb-16">
      <title>{`${workspace.name} – Commitopsy`}</title>
      <WorkspaceLandscape
        workspaceId={workspace.id}
        endpoints={endpoints.data}
        incidents={incidents.data?.incidents}
      >
        <div className="relative lg:w-fit">
          <h1 className="poster max-w-3xl text-hero">
            <Words key={title}>{title}</Words>
          </h1>
          {incident && !latest ? (
            <Perch
              says={
                progress
                  ? "Three steps to your first case. Press me and I’ll lead."
                  : "Nothing to chase. I’m only here for the light."
              }
              className="absolute top-1/2 left-[86%] lg:left-full lg:ml-16"
            />
          ) : null}
        </div>
        {/* The space is held while loading so nothing below it moves. */}
        <div className="mt-2 min-h-20 max-w-3xl font-hand text-[2rem] leading-none sm:min-h-12">
          {said.length > 0 ? <Quips key={said[0]} lines={said} /> : null}
        </div>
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
      </WorkspaceLandscape>

      <div className="mt-10 md:mt-14">
        {latest ? (
          <LeadUp workspaceId={workspace.id} incidentId={String(latest.id)} />
        ) : null}
        {others.length > 0 ? (
          <Part title="Also failing">
            <ul className={billsClass}>
              {others.slice(0, 4).map((item) => (
                <IncidentRow
                  key={item.id}
                  incident={item}
                  workspaceId={workspace.id}
                />
              ))}
            </ul>
            {others.length > 4 ? (
              <p className="pt-4">
                <Link
                  to="/w/$workspaceId/incidents"
                  params={{ workspaceId: workspace.id }}
                  className={linkClass}
                >
                  See all incidents
                </Link>
              </p>
            ) : null}
          </Part>
        ) : null}

        {progress && endpoints.data && github.data !== undefined ? (
          <FirstSteps
            workspaceId={workspace.id}
            endpoints={endpoints.data}
            installations={github.data}
            progress={progress}
          />
        ) : null}

        {/* The first steps already cover whatever isn't recorded. */}
        {progress && !progress.watching ? null : (
          <Part title="Health" lane={health} query={endpoints}>
            {endpoints.data?.length ? (
              <Signals
                workspaceId={workspace.id}
                endpoints={endpoints.data}
                incidents={all}
                limit={8}
              />
            ) : (
              <Link
                to="/w/$workspaceId/endpoints"
                params={{ workspaceId: workspace.id }}
                className={
                  canManage ? `${controlClass} ${primaryClass}` : linkClass
                }
              >
                {canManage ? "Add an endpoint" : "See endpoints"}
              </Link>
            )}
          </Part>
        )}

        <Part title="Incidents" lane={incident} query={incidents}>
          {past.length > 0 ? (
            <ul className={billsClass}>
              {past.map((item) => (
                <IncidentRow
                  key={item.id}
                  incident={item}
                  workspaceId={workspace.id}
                />
              ))}
            </ul>
          ) : null}
        </Part>

        {progress && !github.data?.length ? null : (
          <Part title="Changes" lane={changes} query={github}>
            {github.data?.length === 0 ? (
              // Owners and admins get the first steps instead.
              <p className="text-ink-soft">
                Ask a workspace owner or admin to connect GitHub.
              </p>
            ) : github.data ? (
              <Link
                to="/w/$workspaceId/github"
                params={{ workspaceId: workspace.id }}
                className={`${controlClass} ${secondaryClass}`}
              >
                See GitHub
              </Link>
            ) : null}
          </Part>
        )}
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
      className="mt-6 flex flex-wrap items-end gap-x-10 gap-y-5"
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
      <div className="relative">
        <Link
          to="/w/$workspaceId/incidents/$incidentId"
          params={{ workspaceId, incidentId: String(incident.id) }}
          className={`${controlClass} ${primaryClass}`}
        >
          Investigate
        </Link>
        <Perch
          says="This one first. It’s still failing."
          className="absolute top-1/2 left-full ml-14"
        />
      </div>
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
      className={`${panelClass} mb-14 px-5 pt-6 pb-6 md:px-8`}
    >
      <h2 id="lead-up" className="mb-6 text-xl font-semibold wrap-anywhere">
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

/** One kind of record, and whether it is being kept. */
function Part({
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
    <Section
      id={`part-${title.toLowerCase().replaceAll(" ", "-")}`}
      title={title}
      note={
        // The space is held while loading so nothing below it moves.
        query ? (
          <div className="min-h-12">
            {lane ? (
              <>
                <p
                  className={clsx(
                    "font-medium wrap-anywhere",
                    lane.state === "failing" ? "text-fail" : "text-ink"
                  )}
                >
                  {lane.title}
                </p>
                <p>{lane.detail}</p>
              </>
            ) : query.isError ? null : (
              <p>Loading…</p>
            )}
          </div>
        ) : null
      }
    >
      {query && !lane && query.isError ? (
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
      ) : lane || !query ? (
        children
      ) : null}
    </Section>
  );
}
