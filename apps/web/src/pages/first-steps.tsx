import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { describeError } from "../api/client";
import type { Endpoint, GithubInstallation, Workspace } from "../api/contracts";
import { createEndpoint, deploymentSourcesQuery } from "../api/queries";
import { controlClass, secondaryClass } from "../ui/button";
import { Perch } from "../guide/guide";
import { Section } from "../ui/page";
import { Suspect, type SuspectKind } from "../ui/suspect";
import { ConnectButton } from "./github/connect-button";
import { TEST_ADDRESSES, type TestAddress } from "./first-steps-model";

interface Progress {
  watching: boolean;
  connected: boolean;
}

/**
 * How far a workspace is, read from what it has recorded. Null while that is
 * unknown, once everything is done, and for people who can't change it.
 */
export function useFirstSteps(
  workspace: Workspace,
  endpoints: Endpoint[] | undefined,
  installations: GithubInstallation[] | null | undefined
): Progress | null {
  const connected = !!installations?.some(({ status }) => status === "active");
  const relevant = workspace.role !== "member" && connected;

  const sources = useQueries({
    queries: (relevant ? (endpoints ?? []) : []).map(({ id }) =>
      deploymentSourcesQuery(workspace.id, String(id))
    )
  });

  if (
    workspace.role === "member" ||
    !endpoints ||
    installations === undefined
  ) {
    return null;
  }

  const linked = sources.some(({ data }) =>
    data?.some(({ retiredAt }) => retiredAt === null)
  );
  if (linked || sources.some(({ data }) => !data)) return null;

  return { watching: endpoints.length > 0, connected };
}

/** The three records an investigation needs. Each is a suspect until it exists. */
export function FirstSteps({
  workspaceId,
  endpoints,
  installations,
  progress: { watching, connected }
}: {
  workspaceId: string;
  endpoints: Endpoint[];
  installations: GithubInstallation[] | null;
  progress: Progress;
}) {
  const recorded = Number(watching) + Number(connected);

  return (
    <Section
      id="first-steps"
      title="Set up your first case"
      note={`A case needs a victim, a witness and a link between them. ${recorded} of 3 on record.`}
    >
      <ol className="grid gap-x-8 gap-y-12 md:grid-cols-3">
        <Step
          kind="health"
          done={watching}
          title="Watch an address"
          detail="Two failed checks in a row open an incident. Try it on a test address."
          guide={
            watching
              ? null
              : "Start here. Add “Always fails” and watch what happens."
          }
        >
          <ul aria-label="Test addresses" className="space-y-2">
            {TEST_ADDRESSES.map((test) => (
              <TestRow
                key={test.url}
                test={test}
                workspaceId={workspaceId}
                added={endpoints.find(({ url }) => url === test.url)}
              />
            ))}
          </ul>
          <p className="mt-3">
            <Link
              to="/w/$workspaceId/endpoints"
              params={{ workspaceId }}
              className="inline-flex min-h-11 items-center rounded underline underline-offset-4 md:min-h-8"
            >
              Add your own address
            </Link>
          </p>
        </Step>

        <Step
          kind="run"
          done={connected}
          title="Connect GitHub"
          guide={
            watching && !connected && installations !== null
              ? "Now GitHub. I know it broke, but not what changed."
              : null
          }
          detail={
            connected
              ? "Workflow runs, deployments and pushes are being recorded."
              : installations === null
                ? "GitHub isn’t set up on this server. Whoever runs it needs to configure the GitHub App first."
                : installations.length > 0
                  ? "The connection isn’t active, so changes aren’t being recorded."
                  : "It knows what changed, and when. You choose which repositories Commitopsy can see."
          }
        >
          {connected || installations === null ? null : installations.length ? (
            <GithubLink workspaceId={workspaceId}>
              Check the connection
            </GithubLink>
          ) : (
            <ConnectButton workspaceId={workspaceId} />
          )}
        </Step>

        <Step
          kind="deployment"
          done={false}
          title="Link the two"
          guide={
            watching && connected
              ? "Last one. Tell me which workflow deploys which address."
              : null
          }
          detail={
            watching && connected
              ? "Say which repository deploys which address. Then every failure is compared with its deployments."
              : "Say which repository deploys which address. It needs the first two steps."
          }
        >
          {watching && connected ? (
            <GithubLink workspaceId={workspaceId}>Choose an address</GithubLink>
          ) : null}
        </Step>
      </ol>
    </Section>
  );
}

function Step({
  kind,
  done,
  title,
  detail,
  guide,
  children
}: {
  kind: SuspectKind;
  done: boolean;
  title: string;
  detail: string;
  /** What the guide says, at the step that comes next. */
  guide: string | null;
  children?: ReactNode;
}) {
  return (
    <li>
      <div className="relative mb-5 flex h-20 items-end border-b-2 border-line-strong pl-1">
        {guide ? (
          <Perch says={guide} className="absolute top-9 left-32" />
        ) : null}
        <Suspect
          key={String(done)}
          kind={done ? kind : "unknown"}
          linked
          className={clsx(
            "w-14",
            done && kind === "health" ? "mb-1 h-14" : "h-16",
            done && "word-pop"
          )}
        />
      </div>
      <h3 className="text-lg font-semibold">
        {title}
        {done ? (
          <span className="font-normal text-ink-soft">, on record</span>
        ) : null}
      </h3>
      <p className="mt-1 mb-4 text-pretty text-ink-soft">{detail}</p>
      {children}
    </li>
  );
}

const rowClass = "w-full justify-between! gap-4 text-left";

function TestRow({
  test,
  workspaceId,
  added
}: {
  test: TestAddress;
  workspaceId: string;
  added: Endpoint | undefined;
}) {
  const queryClient = useQueryClient();
  const add = useMutation({
    mutationFn: () =>
      createEndpoint(workspaceId, {
        name: test.name,
        url: test.url,
        intervalSeconds: 30
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "endpoints"]
      });
      toast.success(test.added);
    },
    onError: (error) => toast.error(describeError(error))
  });

  return (
    <li>
      {added ? (
        <Link
          to="/w/$workspaceId/endpoints/$endpointId"
          params={{ workspaceId, endpointId: String(added.id) }}
          className={clsx(
            controlClass,
            rowClass,
            "border border-line hover:bg-hover"
          )}
        >
          {test.behavior}
          <span className="font-normal text-ink-soft">View</span>
        </Link>
      ) : (
        <button
          type="button"
          aria-disabled={add.isPending || undefined}
          onClick={() => {
            if (!add.isPending) add.mutate();
          }}
          className={clsx(
            controlClass,
            secondaryClass,
            rowClass,
            add.isPending && "cursor-progress opacity-70"
          )}
        >
          {test.behavior}
          <span className="font-normal text-ink-soft">
            {add.isPending ? "Adding…" : "Add"}
          </span>
        </button>
      )}
    </li>
  );
}

const GithubLink = ({
  workspaceId,
  children
}: {
  workspaceId: string;
  children: string;
}) => (
  <p>
    <Link
      to="/w/$workspaceId/github"
      params={{ workspaceId }}
      className={`${controlClass} ${secondaryClass}`}
    >
      {children}
    </Link>
  </p>
);
