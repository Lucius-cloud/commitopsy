import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import type { Workspace } from "../../api/contracts";
import { endpointsQuery, recentIncidentsQuery } from "../../api/queries";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { PageHeader, panelClass, panelInset } from "../../ui/page";
import { SignalStage, Signals } from "../overview-signals";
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
      <SignalStage
        workspaceId={workspace.id}
        endpoints={endpoints}
        incidents={incidents.data?.incidents}
      >
        <PageHeader
          title="Endpoints"
          action={canManage && endpoints?.length ? add : null}
        >
          Addresses Commitopsy checks on a schedule, to notice when something
          starts failing.
        </PageHeader>
      </SignalStage>

      {endpoints ? (
        endpoints.length === 0 ? (
          <div className={`${panelClass} ${panelInset} mt-10 py-8`}>
            <p className="text-lg font-semibold">No endpoints are monitored yet</p>
            <p className="mt-1 mb-5 max-w-xl text-ink-soft">
              {canManage
                ? "Add the health page of a service you deploy. Checks start right away."
                : "Ask a workspace owner or admin to add one."}
            </p>
            {canManage ? add : null}
          </div>
        ) : (
          <>
            <div className={`${panelClass} mt-10`}>
              <h2 className={`${panelInset} py-4 text-lg font-semibold`}>
                Every endpoint on the same clock
              </h2>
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
        <div role="alert" className="mt-10">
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
        <p role="status" className="mt-10 text-ink-soft">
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
            toast.success(`${name} is now being checked.`);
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

