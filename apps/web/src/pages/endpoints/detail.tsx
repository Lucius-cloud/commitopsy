import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { ApiError, describeError } from "../../api/client";
import type { Endpoint, Workspace } from "../../api/contracts";
import {
  endpointQuery,
  latestHealthQuery,
  recentIncidentsQuery,
  updateEndpoint
} from "../../api/queries";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { MessagePage } from "../../ui/message-page";
import { Fact, Facts } from "../../ui/facts";
import { PageTitle, panelClass, panelInset, rowsClass } from "../../ui/page";
import { dateTime, duration } from "../../ui/time";
import { IncidentRow } from "../incidents";
import { historyStage } from "../../stage/model";
import { Stage } from "../../stage/stage";
import { EndpointForm } from "./endpoint-form";
import { HealthHistory, ResponseChart, StateText } from "./health";
import { describeEndpoint, summarizeChecks } from "./model";
import { SourceSection } from "./source";

export function EndpointPage({
  workspace,
  endpointId
}: {
  workspace: Workspace;
  endpointId: string;
}) {
  const query = useQuery(endpointQuery(workspace.id, endpointId));

  if (query.data) {
    return <EndpointReport workspace={workspace} endpoint={query.data} />;
  }

  if (!query.isError) {
    return (
      <p role="status" className="py-14 text-ink-soft">
        Loading…
      </p>
    );
  }

  const missing =
    query.error instanceof ApiError &&
    ["endpoint_not_found", "invalid_endpoint_id"].includes(query.error.code);

  return missing ? (
    <MessagePage
      standalone={false}
      title="This endpoint isn’t in this workspace"
      action={
        <Link
          to="/w/$workspaceId/endpoints"
          params={{ workspaceId: workspace.id }}
          className={`${controlClass} ${secondaryClass}`}
        >
          See all endpoints
        </Link>
      }
    >
      <p>The address may be mistyped, or it belongs to another workspace.</p>
    </MessagePage>
  ) : (
    <MessagePage
      standalone={false}
      title="The endpoint couldn’t load"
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

function EndpointReport({
  workspace,
  endpoint
}: {
  workspace: Workspace;
  endpoint: Endpoint;
}) {
  const queryClient = useQueryClient();
  const id = String(endpoint.id);
  const health = useQuery(latestHealthQuery(workspace.id, id, 100));
  const [editing, setEditing] = useState(false);
  const canManage = workspace.role !== "member";
  const last = health.data?.healthChecks[0];
  const summary = health.data && summarizeChecks(health.data.healthChecks);

  const toggle = useMutation({
    mutationFn: () =>
      updateEndpoint(workspace.id, endpoint.id, { enabled: !endpoint.enabled }),
    onSuccess: async ({ enabled }) => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspace.id, "endpoints"]
      });
      toast.success(enabled ? "Checks resumed." : "Checks paused.");
    },
    onError: (error) => toast.error(describeError(error))
  });

  return (
    <article className="pb-8 md:pb-10">
      <title>{`${endpoint.name} – Commitopsy`}</title>
      <Stage
        model={health.data && historyStage(health.data.healthChecks, 60)}
        start={last ? "Its latest checks. Taller took longer to answer." : null}
        end={last ? "Latest" : null}
      >
        <Link
          to="/w/$workspaceId/endpoints"
          params={{ workspaceId: workspace.id }}
          className="inline-block rounded py-2 text-ink-soft underline underline-offset-4 hover:text-ink"
        >
          All endpoints
        </Link>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
          <div className="min-w-0">
            <PageTitle>{endpoint.name}</PageTitle>
            <p className="mt-2 font-mono text-sm text-ink-soft wrap-anywhere">
              {endpoint.url}
            </p>
          </div>
          {canManage ? (
            <div className="flex gap-3">
              <Button onClick={() => setEditing(true)}>Edit</Button>
              <Button pending={toggle.isPending} onClick={() => toggle.mutate()}>
                {endpoint.enabled ? "Pause checks" : "Resume checks"}
              </Button>
            </div>
          ) : null}
        </div>
      </Stage>

      <section
        aria-label="Health now"
        className={`${panelClass} ${panelInset} mt-8 py-6 md:py-8`}
      >
        <p className="text-title tracking-tight [&>span]:font-bold">
          {health.data ? (
            <StateText
              state={describeEndpoint(
                endpoint,
                health.data.healthChecks,
                health.dataUpdatedAt
              )}
            />
          ) : (
            <span className="text-ink-soft">
              {health.isError ? "Health couldn’t load" : "Loading health…"}
            </span>
          )}
        </p>
        {endpoint.enabled ? null : (
          <p className="mt-2 text-ink-soft">
            Failures aren’t noticed while checks are paused, and an open
            incident stays open.
          </p>
        )}
        <Facts>
          <Fact name="Checked every">
            {duration(endpoint.intervalSeconds * 1000)}
          </Fact>
          <Fact name="Last checked">
            {last ? dateTime(last.checkedAt) : "Not yet"}
          </Fact>
          {summary ? (
            <>
              <Fact name={`Last ${summary.total} checks`}>
                {summary.healthy} healthy, {summary.total - summary.healthy}{" "}
                failed
              </Fact>
              <Fact name="Typical response">
                {summary.typicalMs === null
                  ? "None were healthy"
                  : `${summary.typicalMs.toLocaleString()} ms`}
              </Fact>
            </>
          ) : null}
        </Facts>
        {last && health.data ? (
          <div className="mt-8">
            <ResponseChart checks={health.data.healthChecks} />
          </div>
        ) : null}
      </section>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <EndpointIncidents workspaceId={workspace.id} endpointId={endpoint.id} />
        <SourceSection workspace={workspace} endpoint={endpoint} />
      </div>

      <section
        aria-labelledby="health-title"
        className={`${panelClass} ${panelInset} mt-6 py-6`}
      >
        <h2 id="health-title" className="mb-4 text-lg font-semibold">
          Health history
        </h2>
        {last && health.data ? (
          <HealthHistory
            workspaceId={workspace.id}
            endpointId={id}
            latest={health.data}
          />
        ) : health.data ? (
          <p className="text-ink-soft">No checks have been recorded yet.</p>
        ) : health.isError ? (
          <div role="alert">
            <p>{describeError(health.error)}</p>
            <Button
              className="mt-3"
              pending={health.isFetching}
              onClick={() => void health.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <p className="text-ink-soft">Loading…</p>
        )}
      </section>

      <Dialog
        open={editing}
        onClose={() => setEditing(false)}
        title="Edit endpoint"
        description="The address can’t be changed. To check another one, add a new endpoint."
      >
        <EndpointForm
          workspaceId={workspace.id}
          endpoint={endpoint}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            toast.success("Your changes were saved.");
          }}
        />
      </Dialog>
    </article>
  );
}

const SHOWN_INCIDENTS = 5;

function EndpointIncidents({
  workspaceId,
  endpointId
}: {
  workspaceId: string;
  endpointId: number;
}) {
  // The API can't filter incidents by endpoint, so this looks through the
  // latest ones and says so when there are more.
  const { data, isError, error } = useQuery(recentIncidentsQuery(workspaceId));
  const incidents = data?.incidents.filter(
    ({ endpoint }) => endpoint.id === endpointId
  );

  return (
    <section
      aria-labelledby="incidents-title"
      className={`${panelClass} ${panelInset} py-6`}
    >
      <h2 id="incidents-title" className="text-lg font-semibold">
        Incidents
      </h2>
      {incidents ? (
        <>
          {incidents.length > 0 ? (
            <ul className={`${rowsClass} mt-4`}>
              {incidents.slice(0, SHOWN_INCIDENTS).map((incident) => (
                <IncidentRow
                  key={incident.id}
                  incident={incident}
                  workspaceId={workspaceId}
                />
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-ink-soft">
              {data?.page.hasMore
                ? `None among this workspace’s latest ${data.incidents.length} incidents.`
                : "None have been recorded for this endpoint."}
            </p>
          )}
          {incidents.length > SHOWN_INCIDENTS ||
          (incidents.length > 0 && data?.page.hasMore) ? (
            <Link
              to="/w/$workspaceId/incidents"
              params={{ workspaceId }}
              className="mt-3 inline-block rounded py-2 underline underline-offset-4"
            >
              See all incidents in this workspace
            </Link>
          ) : null}
        </>
      ) : (
        <p role={isError ? "alert" : undefined} className="mt-1 text-ink-soft">
          {isError ? describeError(error) : "Loading…"}
        </p>
      )}
    </section>
  );
}
