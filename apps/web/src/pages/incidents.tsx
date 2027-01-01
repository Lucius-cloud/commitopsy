import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useMemo } from "react";

import { describeError } from "../api/client";
import type { IncidentPage, Workspace } from "../api/contracts";
import { incidentsQuery } from "../api/queries";
import { Button } from "../ui/button";
import { PageHeader, rowsClass } from "../ui/page";
import { Suspect } from "../ui/suspect";
import { dateTime, duration } from "../ui/time";
import { Landscape, type Picture } from "./landscape";
import {
  incidentsLandscape,
  placeIncidents,
  type Crater
} from "./landscape-model";

type Incident = IncidentPage["incidents"][number];

export function IncidentsPage({ workspace }: { workspace: Workspace }) {
  const query = useInfiniteQuery(incidentsQuery(workspace.id));
  const incidents = query.data?.pages.flatMap((page) => page.incidents);

  // Open incidents have no length yet, so they don't set the scale.
  const longest = Math.max(
    1,
    ...(incidents ?? []).map((item) => lasted(item) ?? 0)
  );

  // Queries return new objects on every refresh, so compare what is drawn.
  const seen = query.dataUpdatedAt;
  const version = incidents?.map(({ id, status }) => id + status).join();
  const { span, draw } = useMemo(
    () => incidentsPicture(incidents ?? [], seen),
    // `version` stands for the rest.
    [version]
  );

  return (
    <div className="pb-10 md:pb-16">
      <title>{`Incidents – ${workspace.name} – Commitopsy`}</title>
      <Landscape span={incidents ? span : undefined} draw={draw}>
        <PageHeader
          title="Incidents"
          guide={
            incidents === undefined
              ? null
              : incidents.length === 0
                ? "I checked every drawer. Nothing."
                : "Open one. I’ll show you what changed before it."
          }
        >
          Two failed health checks in a row open an incident. Open one to see
          what changed before it.
        </PageHeader>
      </Landscape>

      {incidents === undefined ? (
        query.isError ? null : (
          <p role="status" className="py-10 text-ink-soft">
            Loading…
          </p>
        )
      ) : incidents.length === 0 ? (
        <div className="flex items-end gap-6 border-t border-line pt-10">
          <span className="w-20 shrink-0 border-b-2 border-ink-soft">
            <Suspect kind="unknown" linked={false} className="h-24 w-full" />
          </span>
          <div>
            <p className="text-xl font-semibold">
              No incidents have been recorded in this workspace.
            </p>
            <p className="mt-1 text-ink-soft">
              The line-up room is empty. Enjoy the quiet.
            </p>
          </div>
        </div>
      ) : (
        <ul className={`${rowsClass} mt-6`}>
          {incidents.map((incident) => (
            <LedgerRow
              key={incident.id}
              incident={incident}
              workspaceId={workspace.id}
              longest={longest}
            />
          ))}
        </ul>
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

const MOST_CRATERS = 40;
const MOST_SIGNS = 4;

/** Each incident leaves a crater where it happened, as large as it was long. */
function incidentsPicture(incidents: Incident[], now: number) {
  const craters = placeIncidents(incidents.slice(0, MOST_CRATERS), now);
  // Labels for the ones that matter most, unless they would cover each other.
  const named: Crater[] = [];
  for (const crater of craters.toSorted(
    (left, right) =>
      Number(right.incident.status === "open") -
        Number(left.incident.status === "open") || right.lasted - left.lasted
  )) {
    const crowded = named.some(
      ({ column, row }) =>
        Math.abs(column - crater.column) < 16 && Math.abs(row - crater.row) < 7
    );
    if (!crowded && named.length < MOST_SIGNS) named.push(crater);
  }
  const picture: Picture = {
    shape: incidentsLandscape(craters),
    signs: named.map(({ incident, column, row, lasted }) => ({
      key: String(incident.id),
      text: `${incident.endpoint.name}, ${incident.status === "open" ? "still failing" : duration(lasted)}`,
      tone: incident.status === "open" ? "fail" : "plain",
      column,
      row: row - 2,
      height: 0.6
    })),
    middle: (craters[0]?.column ?? 48) - 5
  };

  return { span: { start: now - 1, end: now }, draw: () => picture };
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
        className="-mx-4 grid items-center gap-x-10 gap-y-4 rounded-lg px-4 py-6 hover:bg-hover md:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1.2fr)] md:py-8"
      >
        <span className="poster text-title">
          {open ? (
            <span className="text-fail">Still failing</span>
          ) : length === null ? (
            <span className="text-ink-soft">Recovered</span>
          ) : (
            <>
              <span className="sr-only">Failed for </span>
              {duration(length)}
            </>
          )}
        </span>
        <span>
          <span className="block text-lg font-semibold wrap-anywhere">
            {endpoint.name}
          </span>
          <time dateTime={startedAt} className="block text-ink-soft">
            {dateTime(startedAt)}
          </time>
        </span>
        <span aria-hidden className="block h-10">
          {open || length !== null ? (
            <span
              className={clsx(
                "block h-full min-w-1 rounded-r-sm border-l-[3px] border-fail",
                open ? "bg-fail mask-r-from-30%" : "bg-fail/35"
              )}
              style={{
                width: open ? "100%" : `${((length ?? 0) / longest) * 85}%`
              }}
            />
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** A short row, for lists inside other pages. */
export function IncidentRow({
  incident: { id, status, startedAt, recoveredAt, endpoint },
  workspaceId,
  named = true
}: {
  incident: Incident;
  workspaceId: string;
  /** False where every row is about the same endpoint. */
  named?: boolean;
}) {
  return (
    <li className="border-b border-line">
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(id) }}
        className="-mx-4 grid gap-x-8 gap-y-1 rounded-lg px-4 py-5 hover:bg-hover md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]"
      >
        {named ? (
          <span className="text-lg font-semibold wrap-anywhere">
            {endpoint.name}
          </span>
        ) : null}
        <time
          dateTime={startedAt}
          className={named ? "text-ink-soft" : "text-lg font-semibold"}
        >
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
