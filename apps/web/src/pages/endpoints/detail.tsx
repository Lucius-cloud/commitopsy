import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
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
import { DoorSign } from "../../paper/door-sign";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { MenuItem, MenuPopup, MenuRoot, MenuTrigger } from "../../ui/menu";
import { MessagePage } from "../../ui/message-page";
import { Fact, Facts } from "../../ui/facts";
import { PageTitle, PageTop, Section } from "../../ui/page";
import { Skeleton } from "../../ui/skeleton";
import { dateTime, duration } from "../../ui/time";
import { billsClass, IncidentRow } from "../incidents";
import { EndpointForm } from "./endpoint-form";
import { HealthHistory, ResponseChart } from "./health";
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
    return <Skeleton title />;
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
      toast.success(
        enabled
          ? "Checks resumed. Eyes open."
          : "Checks paused. I’ll look away."
      );
    },
    onError: (error) => toast.error(describeError(error))
  });

  const now = (
    <div>
      {health.data ? (
        <DoorSign
          large
          state={describeEndpoint(
            endpoint,
            health.data.healthChecks,
            health.dataUpdatedAt
          )}
        />
      ) : (
        <p className="min-h-25 text-title text-ink-soft">
          {health.isError ? "Health couldn’t load" : "Loading health…"}
        </p>
      )}
      {endpoint.enabled ? null : (
        <p className="mt-2 max-w-xl text-ink-soft">
          Failures aren’t noticed while checks are paused, and an open incident
          stays open.
        </p>
      )}
    </div>
  );

  return (
    <article className="pb-8 md:pb-10">
      <title>{`${endpoint.name} – Commitopsy`}</title>
      <PageTop>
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
            <div data-guide="endpoint-actions" className="relative">
              <MenuRoot>
                <MenuTrigger className="border border-line bg-raised font-medium">
                  Manage
                  <ChevronDown aria-hidden size={16} />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => setEditing(true)}>
                    Edit endpoint
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      if (!toggle.isPending) toggle.mutate();
                    }}
                  >
                    {endpoint.enabled ? "Pause checks" : "Resume checks"}
                  </MenuItem>
                </MenuPopup>
              </MenuRoot>
            </div>
          ) : null}
        </div>
      </PageTop>

      <section aria-label="Health now" className="pt-10 pb-14 md:pt-14">
        {health.data && last ? (
          <ResponseChart checks={health.data.healthChecks}>{now}</ResponseChart>
        ) : (
          now
        )}
        <div className="mt-8">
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
        </div>
      </section>

      <EndpointIncidents workspaceId={workspace.id} endpointId={endpoint.id} />
      <SourceSection workspace={workspace} endpoint={endpoint} />

      <Section
        id="health-title"
        title="Health history"
        note="Every recorded check, newest first."
      >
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
      </Section>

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
    <Section
      id="incidents-title"
      title="Incidents"
      aside={
        incidents &&
        (incidents.length > SHOWN_INCIDENTS ||
          (incidents.length > 0 && data?.page.hasMore)) ? (
          <Link
            to="/w/$workspaceId/incidents"
            params={{ workspaceId }}
            className="rounded py-2 underline underline-offset-4"
          >
            See all incidents in this workspace
          </Link>
        ) : null
      }
    >
      {incidents ? (
        incidents.length > 0 ? (
          <ul className={billsClass}>
            {incidents.slice(0, SHOWN_INCIDENTS).map((incident) => (
              <IncidentRow
                key={incident.id}
                incident={incident}
                workspaceId={workspaceId}
                named={false}
              />
            ))}
          </ul>
        ) : (
          <p className="text-ink-soft">
            {data?.page.hasMore
              ? `None among this workspace’s latest ${data.incidents.length} incidents.`
              : "None have been recorded for this endpoint."}
          </p>
        )
      ) : (
        <p role={isError ? "alert" : undefined} className="text-ink-soft">
          {isError ? describeError(error) : "Loading…"}
        </p>
      )}
    </Section>
  );
}
