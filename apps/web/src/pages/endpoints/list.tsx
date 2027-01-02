import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import type { Workspace } from "../../api/contracts";
import { endpointsQuery, recentIncidentsQuery } from "../../api/queries";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { PageHeader, PageTop } from "../../ui/page";
import { Skeleton } from "../../ui/skeleton";
import { Signals, useSignals } from "../overview-signals";
import { EndpointForm } from "./endpoint-form";
import { describeEndpoint, summarizeEndpoints } from "./model";

// The API has no combined list of endpoints and their health, so each row
// asks for its own. Showing them in steps keeps the number of requests low.
const STEP = 20;

export function EndpointsPage({ workspace }: { workspace: Workspace }) {
  const query = useQuery(endpointsQuery(workspace.id));
  const incidents = useQuery(recentIncidentsQuery(workspace.id));
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(STEP);
  const canManage = workspace.role !== "member";
  const endpoints = query.data;
  const signals = useSignals(
    workspace.id,
    endpoints ?? [],
    incidents.data?.incidents ?? [],
    limit
  );
  // Waits for all of them, so the count doesn't climb while loading.
  const states = signals.results.flatMap(({ data, dataUpdatedAt }, index) =>
    data
      ? [
          describeEndpoint(
            signals.shown[index]!,
            data.healthChecks,
            dataUpdatedAt
          )
        ]
      : []
  );
  const summary =
    states.length === signals.shown.length ? summarizeEndpoints(states) : null;

  const add = (
    <Button
      variant="primary"
      data-guide="add-endpoint"
      onClick={() => setAdding(true)}
    >
      Add endpoint
    </Button>
  );

  return (
    <div className="pb-10 md:pb-16">
      <title>{`Endpoints – ${workspace.name} – Commitopsy`}</title>
      <PageTop>
        <PageHeader
          title="Endpoints"
          action={canManage && endpoints?.length ? add : null}
        >
          {endpoints?.length ? (
            // The space is held, so the list stays where it is.
            <span role="status" className="block min-h-7">
              {summary ? (
                <span
                  className={clsx(
                    "font-medium",
                    summary.failing > 0 ? "text-fail" : "text-ink"
                  )}
                >
                  {summary.failing > 0 ? "✕ " : null}
                  {summary.text}
                </span>
              ) : null}
            </span>
          ) : (
            "Addresses Commitopsy checks on a schedule, to notice when something starts failing."
          )}
        </PageHeader>
      </PageTop>

      {endpoints ? (
        endpoints.length === 0 ? (
          <div className="py-10 md:py-14">
            <p className="text-xl font-semibold">
              No endpoints are monitored yet
            </p>
            <p className="mt-1 mb-5 max-w-xl text-ink-soft">
              {canManage
                ? "Add the health page of a service you deploy. Checks start right away."
                : "Ask a workspace owner or admin to add one."}
            </p>
            {canManage ? add : null}
          </div>
        ) : (
          <>
            <div data-guide="charts" className="relative pt-4 md:pt-8">
              <h2 className="sr-only">Every endpoint on the same clock</h2>
              <Signals
                workspaceId={workspace.id}
                endpoints={endpoints}
                incidents={incidents.data?.incidents ?? []}
                limit={limit}
                detailed
              />
            </div>
            {endpoints.length > limit ? (
              <Button
                className="mt-8"
                onClick={() => setLimit((current) => current + STEP)}
              >
                Show more ({endpoints.length - limit} left)
              </Button>
            ) : null}
          </>
        )
      ) : query.isError ? (
        <div role="alert" className="pt-10">
          <p>{describeError(query.error)}</p>
          <Button
            className="mt-3"
            pending={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <Skeleton />
      )}

      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        title="Add an endpoint"
      >
        <EndpointForm
          workspaceId={workspace.id}
          existing={endpoints ?? []}
          onCancel={() => setAdding(false)}
          onSaved={({ id, name }) => {
            toast.success(`${name} is now being checked. No pressure.`);
            void navigate({
              to: "/w/$workspaceId/endpoints/$endpointId",
              params: { workspaceId: workspace.id, endpointId: String(id) }
            });
          }}
        />
      </Dialog>
    </div>
  );
}
