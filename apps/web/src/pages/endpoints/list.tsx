import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import type { Workspace } from "../../api/contracts";
import { endpointsQuery, recentIncidentsQuery } from "../../api/queries";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { PageHeader, PageTop } from "../../ui/page";
import { Signals } from "../overview-signals";
import { EndpointForm } from "./endpoint-form";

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

  const add = (
    <Button variant="primary" onClick={() => setAdding(true)}>
      Add endpoint
    </Button>
  );

  return (
    <div className="pb-10 md:pb-16">
      <title>{`Endpoints – ${workspace.name} – Commitopsy`}</title>
      <PageTop>
        <PageHeader
          title="Endpoints"
          guide={
            endpoints === undefined
              ? null
              : endpoints.length === 0
                ? "Give me an address. Two failed checks in a row and I open a case."
                : "Same clock for all of them. Look for who fell over first."
          }
          action={canManage && endpoints?.length ? add : null}
        >
          Addresses Commitopsy checks on a schedule, to notice when something
          starts failing.
        </PageHeader>
      </PageTop>

      {endpoints ? (
        endpoints.length === 0 ? (
          <div className="border-t border-line py-10">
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
            <div className="border-t border-line">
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
        <div role="alert">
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
        <p role="status" className="text-ink-soft">
          Loading…
        </p>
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
