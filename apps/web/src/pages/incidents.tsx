import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";

import { describeError } from "../api/client";
import type { IncidentPage, Workspace } from "../api/contracts";
import { incidentsQuery } from "../api/queries";
import { Button } from "../ui/button";
import { outageStage } from "../stage/model";
import { Stage } from "../stage/stage";
import { PageHeader, panelClass, panelInset, rowsClass } from "../ui/page";
import { dateTime, duration } from "../ui/time";

type Incident = IncidentPage["incidents"][number];

export function IncidentsPage({ workspace }: { workspace: Workspace }) {
  const query = useInfiniteQuery(incidentsQuery(workspace.id));
  const incidents = query.data?.pages.flatMap((page) => page.incidents);

  // Open incidents have no length yet, so they don't set the scale.
  const longest = Math.max(1, ...(incidents ?? []).map((item) => lasted(item) ?? 0));

  return (
    <div className="pb-10 md:pb-16">
      <title>{`Incidents – ${workspace.name} – Commitopsy`}</title>
      <Stage
        model={incidents && outageStage(incidents, 6)}
        start={
          incidents?.length ? "Each light is an outage, newest in front." : null
        }
      >
        <PageHeader title="Incidents">
          Two failed health checks in a row open an incident. Open one to see
          what changed before it.
        </PageHeader>
      </Stage>

      {incidents === undefined ? (
        query.isError ? null : (
          <p role="status" className="mt-10 text-ink-soft">
            Loading…
          </p>
        )
      ) : incidents.length === 0 ? (
        <p className={`${panelClass} mt-10 p-6 text-lg font-medium`}>
          No incidents have been recorded in this workspace.
        </p>
      ) : (
        <div className={`${panelClass} mt-10`}>
          <p className={`${panelInset} py-4 text-sm text-ink-soft`}>
            Longer bars failed for longer. An open incident runs off the edge.
          </p>
          <ul className={rowsClass}>
            {incidents.map((incident) => (
              <LedgerRow
                key={incident.id}
                incident={incident}
                workspaceId={workspace.id}
                longest={longest}
              />
            ))}
          </ul>
        </div>
      )}

      {query.isError ? (
        <div role="alert" className="mt-8">
          <p>{describeError(query.error)}</p>
          <Button
            className="mt-3"
            pending={query.isFetching}
            onClick={() =>
              void (query.isFetchNextPageError
                ? query.fetchNextPage()
                : query.refetch())
            }
          >
            Try again
          </Button>
        </div>
      ) : query.hasNextPage ? (
        <Button
          className="mt-8"
          pending={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Show older incidents"}
        </Button>
      ) : null}
    </div>
  );
}

/** Null while the incident is open. */
const lasted = ({ status, startedAt, recoveredAt }: Incident) =>
  status === "open" || !recoveredAt
    ? null
    : Date.parse(recoveredAt) - Date.parse(startedAt);

function LedgerRow({
  incident,
  workspaceId,
  longest
}: {
  incident: Incident;
  workspaceId: string;
  longest: number;
}) {
  const { id, status, startedAt, endpoint } = incident;
  const open = status === "open";
  const length = lasted(incident);

  return (
    <li className="border-b border-line">
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(id) }}
        className={`${panelInset} grid items-center gap-x-8 gap-y-3 py-4 hover:bg-hover md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_9rem]`}
      >
        <span>
          <span className="block font-medium wrap-anywhere">
            {endpoint.name}
          </span>
          <time dateTime={startedAt} className="block text-sm text-ink-soft">
            {dateTime(startedAt)}
          </time>
        </span>
        <span aria-hidden className="block h-8">
          {open || length !== null ? (
            <span
              className={clsx(
                "block h-full min-w-1 border-l-2 border-fail",
                open ? "bg-fail/60 mask-r-from-30%" : "bg-fail/25"
              )}
              style={{
                width: open ? "100%" : `${((length ?? 0) / longest) * 85}%`
              }}
            />
          ) : null}
        </span>
        <span className="md:text-right">
          {open ? (
            <span className="font-semibold text-fail">Still failing</span>
          ) : length === null ? (
            <span className="text-ink-soft">Recovered</span>
          ) : (
            <>
              <span className="sr-only">Failed for </span>
              <span className="font-semibold">{duration(length)}</span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

/** A short row, for lists inside other pages. */
export function IncidentRow({
  incident: { id, status, startedAt, recoveredAt, endpoint },
  workspaceId
}: {
  incident: IncidentPage["incidents"][number];
  workspaceId: string;
}) {
  return (
    <li className="border-b border-line">
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(id) }}
        className="-mx-3 grid gap-x-8 gap-y-1 rounded px-3 py-4 hover:bg-hover md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]"
      >
        <span className="font-medium wrap-anywhere">{endpoint.name}</span>
        <time dateTime={startedAt} className="text-ink-soft">
          {dateTime(startedAt)}
        </time>
        {status === "open" ? (
          <span className="font-medium text-fail">Still failing</span>
        ) : (
          <span className="text-ink-soft">
            {recoveredAt
              ? `Failed for ${duration(Date.parse(recoveredAt) - Date.parse(startedAt))}`
              : "Recovered"}
          </span>
        )}
      </Link>
    </li>
  );
}
