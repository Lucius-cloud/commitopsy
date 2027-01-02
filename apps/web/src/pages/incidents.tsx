import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useMemo } from "react";

import { describeError } from "../api/client";
import type { IncidentPage, Workspace } from "../api/contracts";
import { incidentsQuery } from "../api/queries";
import { Button } from "../ui/button";
import { PageHeader } from "../ui/page";
import { Skeleton } from "../ui/skeleton";
import { Suspect } from "../ui/suspect";
import { clock, dateTime, day, duration } from "../ui/time";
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
        <PageHeader title="Incidents">
          Two failed health checks in a row open an incident. Open one to see
          what changed before it.
        </PageHeader>
      </Landscape>

      {incidents === undefined ? (
        query.isError ? null : (
          <Skeleton className="pt-10" />
        )
      ) : incidents.length === 0 ? (
        <div className="flex items-end gap-6 pt-10 md:pt-14">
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
        <div
          data-guide="incident-list"
          className="relative mt-10 grid gap-12 md:mt-14 md:gap-16"
        >
          {byDay(incidents).map(([name, group]) => (
            <section
              key={name}
              aria-label={name}
              className="grid gap-x-8 gap-y-4 @min-[62rem]:grid-cols-[13rem_minmax(0,1fr)]"
            >
              <h2 className="text-xl font-semibold text-balance @min-[62rem]:pt-5">
                {name}
              </h2>
              <ul className={billsClass}>
                {group.map((incident) => (
                  <LedgerRow
                    key={incident.id}
                    incident={incident}
                    workspaceId={workspace.id}
                    longest={longest}
                  />
                ))}
              </ul>
            </section>
          ))}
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

/** What is still open comes first, and then a group for each day. */
export function byDay(incidents: Incident[]) {
  const groups = new Map<string, Incident[]>();
  for (const incident of incidents.toSorted(
    (left, right) =>
      Number(right.status === "open") - Number(left.status === "open")
  )) {
    const name =
      incident.status === "open" ? "Still open" : day(incident.startedAt);
    groups.set(name, [...(groups.get(name) ?? []), incident]);
  }
  return [...groups];
}

/** Null while the incident is open. */
const lasted = ({ status, startedAt, recoveredAt }: Incident) =>
  status === "open" || !recoveredAt
    ? null
    : Date.parse(recoveredAt) - Date.parse(startedAt);

/** An incident as a bill: what it cost in time, and whether it is settled. */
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
    <li>
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(id) }}
        className={billLink}
      >
        <span className="torn grid bg-paper pb-4 text-print md:grid-cols-[14rem_minmax(0,1fr)_auto]">
          <span className="flex items-center justify-between gap-4 border-dashed border-print/40 px-5 pt-5 md:border-r-2 md:px-7 md:py-7">
            <span className="poster text-title">
              {length === null ? (
                open ? (
                  "Still counting"
                ) : (
                  "Not recorded"
                )
              ) : (
                <>
                  <span className="sr-only">Failed for </span>
                  {duration(length)}
                </>
              )}
            </span>
            <Settled open={open} className="md:hidden" />
          </span>
          <span className="min-w-0 px-5 py-4 md:px-7 md:py-6">
            <span className="block text-lg font-semibold wrap-anywhere">
              {endpoint.name}
            </span>
            <time
              dateTime={startedAt}
              className="mt-1 block font-print text-sm text-print/75"
            >
              {open ? dateTime(startedAt) : clock(startedAt)}
            </time>
            {open || length !== null ? (
              <span
                aria-hidden
                className={clsx(
                  "mt-4 block h-2 min-w-1 bg-stamp",
                  open && "mask-r-from-40%"
                )}
                style={{
                  width: open ? "100%" : `${((length ?? 0) / longest) * 100}%`
                }}
              />
            ) : null}
          </span>
          <span className="hidden items-center px-7 md:flex">
            <Settled open={open} />
          </span>
        </span>
      </Link>
    </li>
  );
}

const billLink =
  "paper-shadow block rounded-sm transition-[translate] duration-200 ease-out motion-safe:hover:-translate-y-1";

/** The stamp on a bill. */
const Settled = ({
  open,
  className
}: {
  open: boolean;
  className?: string;
}) => (
  <span
    className={clsx(
      "shrink-0 -rotate-4 rounded-md border-[3px] px-3 py-1 text-lg leading-tight font-semibold",
      open ? "border-stamp text-stamp" : "border-print/65 text-print/75",
      className
    )}
  >
    {open ? "Still failing" : "Recovered"}
  </span>
);

/** A small bill, for lists inside other pages. */
export function IncidentRow({
  incident,
  workspaceId,
  named = true
}: {
  incident: Incident;
  workspaceId: string;
  /** False where every row is about the same endpoint. */
  named?: boolean;
}) {
  const { id, status, startedAt, endpoint } = incident;
  const length = lasted(incident);

  return (
    <li>
      <Link
        to="/w/$workspaceId/incidents/$incidentId"
        params={{ workspaceId, incidentId: String(id) }}
        className={billLink}
      >
        <span className="torn flex flex-wrap items-center justify-between gap-x-6 gap-y-3 bg-paper px-5 pt-4 pb-7 text-print">
          <span className="min-w-0">
            {named ? (
              <span className="block text-lg font-semibold wrap-anywhere">
                {endpoint.name}
              </span>
            ) : null}
            <time
              dateTime={startedAt}
              className={
                named
                  ? "font-print text-sm text-print/75"
                  : "block text-lg font-semibold"
              }
            >
              {dateTime(startedAt)}
            </time>
          </span>
          {length === null ? (
            <Settled open={status === "open"} />
          ) : (
            <span className="font-print">{`Failed for ${duration(length)}`}</span>
          )}
        </span>
      </Link>
    </li>
  );
}

/** For a list of bills. */
export const billsClass = "grid gap-4";
