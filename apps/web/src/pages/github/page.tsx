import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient
} from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import clsx from "clsx";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import type {
  Endpoint,
  GithubInstallation,
  Workspace
} from "../../api/contracts";
import {
  deploymentSourcesQuery,
  endpointsQuery,
  githubCatalogQuery,
  syncRepositories,
  workflowsQuery
} from "../../api/queries";
import { Button, controlClass, secondaryClass } from "../../ui/button";
import { Fact, Facts } from "../../ui/facts";
import { Field, inputClass } from "../../ui/field";
import { PageHeader, panelClass, panelInset, rowsClass } from "../../ui/page";
import { dateTime } from "../../ui/time";
import { sourceStage } from "../../stage/model";
import { Stage } from "../../stage/stage";
import { ConnectButton } from "./connect-button";
import {
  describeStatus,
  describeSyncProblem,
  filterRepositories,
  manageUrl
} from "./model";

const STEP = 20;

export function GithubPage({ workspace }: { workspace: Workspace }) {
  const query = useQuery(githubCatalogQuery(workspace.id));
  const canManage = workspace.role !== "member";
  const installations = query.data;

  return (
    <div className="pb-10 md:pb-16">
      <title>{`GitHub – ${workspace.name} – Commitopsy`}</title>
      <SourceStage
        workspaceId={workspace.id}
        connected={Boolean(installations?.length)}
      >
        <PageHeader
          title="GitHub"
          action={
            canManage && installations?.length ? (
              <ConnectButton workspaceId={workspace.id} another />
            ) : null
          }
        >
          The accounts whose deployments, workflow runs and pushes are recorded
          as evidence for incidents.
        </PageHeader>
      </SourceStage>

      {installations === undefined ? (
        query.isError ? (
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
        )
      ) : installations === null ? (
        <Empty title="GitHub isn’t set up on this server">
          Whoever runs this server needs to configure the GitHub App before a
          workspace can connect.
        </Empty>
      ) : installations.length === 0 ? (
        <Empty title="No GitHub account is connected">
          {canManage
            ? "Without one, incidents can’t be compared with changes. You choose on GitHub which repositories Commitopsy can see."
            : "Ask a workspace owner or admin to connect one."}
          {canManage ? (
            <span className="mt-5 block">
              <ConnectButton workspaceId={workspace.id} />
            </span>
          ) : null}
        </Empty>
      ) : (
        <>
          <EndpointSources workspaceId={workspace.id} />
          {installations.map((installation) => (
            <Installation
              key={installation.installationId}
              installation={installation}
              workspaceId={workspace.id}
              canManage={canManage}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** A light for each endpoint that has a repository to be compared with. */
function SourceStage({
  workspaceId,
  connected,
  children
}: {
  workspaceId: string;
  connected: boolean;
  children: ReactNode;
}) {
  const endpoints = useQuery({
    ...endpointsQuery(workspaceId),
    enabled: connected
  });
  const sources = useQueries({
    queries: (connected ? (endpoints.data ?? []) : [])
      .slice(0, 6)
      .map(({ id }) => deploymentSourcesQuery(workspaceId, String(id)))
  });
  const linked = sources.map(
    ({ data }) => data?.some(({ retiredAt }) => retiredAt === null) ?? false
  );
  const loading =
    connected &&
    (endpoints.isPending || sources.some(({ isPending }) => isPending));

  return (
    <Stage
      model={loading ? undefined : sourceStage(linked)}
      start={
        linked.includes(true)
          ? "Each light is an endpoint with a repository to compare it with."
          : null
      }
    >
      {children}
    </Stage>
  );
}

const Empty = ({
  title,
  children
}: {
  title: string;
  children: ReactNode;
}) => (
  <div className={`${panelClass} ${panelInset} mt-10 py-8`}>
    <p className="text-lg font-semibold">{title}</p>
    <div className="mt-1 max-w-xl text-ink-soft">{children}</div>
  </div>
);

function Installation({
  installation,
  workspaceId,
  canManage
}: {
  installation: GithubInstallation;
  workspaceId: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const {
    accountLogin,
    accountType,
    installationId,
    repositories,
    repositoriesSyncedAt,
    repositorySelection,
    status
  } = installation;
  const problem = describeStatus(status);
  const titleId = `installation-${installationId}`;

  const sync = useMutation({
    mutationFn: () => syncRepositories(workspaceId, installationId),
    onSuccess: ({ repositoryCount }) =>
      toast.success(
        `${accountLogin} has ${repositoryCount.toLocaleString()} ${repositoryCount === 1 ? "repository" : "repositories"} available.`
      ),
    // A refresh that lost to a newer one still means there is a newer list.
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "github"]
      })
  });

  return (
    <section
      aria-labelledby={titleId}
      className={`${panelClass} ${panelInset} mt-6 py-6`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 id={titleId} className="text-xl font-bold wrap-anywhere">
          {accountLogin}
        </h2>
        {canManage && status !== "removed" ? (
          <div className="flex flex-wrap gap-3">
            <Button pending={sync.isPending} onClick={() => sync.mutate()}>
              {sync.isPending ? "Refreshing…" : "Refresh repositories"}
            </Button>
            <a
              href={manageUrl(installation)}
              target="_blank"
              rel="noreferrer"
              className={`${controlClass} ${secondaryClass}`}
            >
              Manage on GitHub
              <ExternalLink aria-hidden size={16} />
              <span className="sr-only">{accountLogin} (new tab)</span>
            </a>
          </div>
        ) : null}
      </div>

      {problem ? <p className="mt-3 max-w-2xl">{problem}</p> : null}
      {sync.isError ? (
        <p role="alert" className="mt-3 max-w-2xl">
          {describeSyncProblem(sync.error)}
        </p>
      ) : null}

      <Facts>
        <Fact name="Account">
          {accountType === "Organization" ? "Organization" : "Personal"}
        </Fact>
        <Fact name="Access">
          {repositorySelection === "all"
            ? "All repositories"
            : "Repositories chosen on GitHub"}
        </Fact>
        <Fact name="List last refreshed">
          {repositoriesSyncedAt ? dateTime(repositoriesSyncedAt) : "Never"}
        </Fact>
      </Facts>

      {status === "removed" ? null : repositories.length > 0 ? (
        <Repositories installation={installation} workspaceId={workspaceId} />
      ) : (
        <p className="mt-6 text-ink-soft">
          {repositoriesSyncedAt
            ? "Commitopsy has no access to any repository here. Choose some on GitHub, then refresh."
            : canManage && status === "active"
              ? "The repositories haven’t been loaded yet. Refresh to load them."
              : "The repositories haven’t been loaded yet."}
        </p>
      )}
    </section>
  );
}

function Repositories({
  installation: { accountLogin, installationId, repositories, status },
  workspaceId
}: {
  installation: GithubInstallation;
  workspaceId: string;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(STEP);
  const found = filterRepositories(repositories, search);

  return (
    <div className="mt-8">
      {repositories.length > 8 ? (
        <div className="mb-4 max-w-sm">
          <Field label={`Search ${accountLogin}’s repositories`}>
            {(control) => (
              <input
                {...control}
                type="search"
                className={inputClass}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setLimit(STEP);
                }}
              />
            )}
          </Field>
        </div>
      ) : null}
      <p role="status" className="text-sm text-ink-soft">
        {search.trim()
          ? `${found.length.toLocaleString()} of ${repositories.length.toLocaleString()} repositories match`
          : `${repositories.length.toLocaleString()} ${repositories.length === 1 ? "repository" : "repositories"}. Open one to see its workflows.`}
      </p>
      <ul className={`${rowsClass} mt-2`}>
        {found.slice(0, limit).map((repository) => (
          <Repository
            key={repository.repositoryId}
            repository={repository}
            installationId={installationId}
            workspaceId={workspaceId}
            usable={
              status === "active" && !repository.archived && !repository.disabled
            }
          />
        ))}
      </ul>
      {found.length > limit ? (
        <Button
          className="mt-4"
          onClick={() => setLimit((current) => current + STEP)}
        >
          Show more ({(found.length - limit).toLocaleString()} left)
        </Button>
      ) : null}
    </div>
  );
}

function Repository({
  repository: { repositoryId, fullName, visibility, archived, disabled },
  installationId,
  workspaceId,
  usable
}: {
  repository: GithubInstallation["repositories"][number];
  installationId: string;
  workspaceId: string;
  usable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const state = archived ? "archived" : disabled ? "disabled" : null;

  return (
    <li className="border-b border-line">
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="-mx-3 cursor-pointer rounded px-3 py-3 hover:bg-hover">
          <span className="font-medium wrap-anywhere">{fullName}</span>{" "}
          <span className="text-sm text-ink-soft">
            {[visibility, state].filter(Boolean).join(", ")}
          </span>
        </summary>
        <div className="pt-1 pb-5 pl-4">
          {!usable ? (
            <p className="text-ink-soft">
              {state
                ? `This repository is ${state} on GitHub, so it can’t be linked to an endpoint.`
                : "Workflows can’t be read through this connection."}
            </p>
          ) : open ? (
            <Workflows
              workspaceId={workspaceId}
              installationId={installationId}
              repositoryId={repositoryId}
            />
          ) : null}
        </div>
      </details>
    </li>
  );
}

function Workflows(props: {
  workspaceId: string;
  installationId: string;
  repositoryId: string;
}) {
  const query = useQuery(
    workflowsQuery(props.workspaceId, props.installationId, props.repositoryId)
  );

  if (query.isError) {
    return (
      <div role="alert">
        <p>GitHub didn’t return the workflows. Try again in a moment.</p>
        <Button
          className="mt-3"
          pending={query.isFetching}
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!query.data) {
    return (
      <p role="status" className="text-ink-soft">
        Loading from GitHub…
      </p>
    );
  }
  if (query.data.length === 0) {
    return (
      <p className="text-ink-soft">
        This repository has no GitHub Actions workflows.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {query.data.map(({ id, name, path, state }) => (
        <li key={id} className="wrap-anywhere">
          {name ?? path}
          <span className="block font-mono text-sm text-ink-soft">
            {path}
            {state === "active" ? null : " (turned off on GitHub)"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function EndpointSources({ workspaceId }: { workspaceId: string }) {
  const query = useQuery(endpointsQuery(workspaceId));
  const [limit, setLimit] = useState(STEP);

  return (
    <section
      aria-labelledby="usage-title"
      className={`${panelClass} ${panelInset} mt-10 py-6`}
    >
      <h2 id="usage-title" className="text-lg font-semibold">
        What each endpoint is compared with
      </h2>
      <p className="mt-1 max-w-2xl text-ink-soft">
        A solid line means a repository is linked. A dotted one means there is
        nothing to compare its incidents with. Open an endpoint to change it.
      </p>
      {query.data ? (
        query.data.length === 0 ? (
          <p className="mt-4">
            No endpoints yet.{" "}
            <Link
              to="/w/$workspaceId/endpoints"
              params={{ workspaceId }}
              className="rounded underline underline-offset-4"
            >
              Go to endpoints
            </Link>
          </p>
        ) : (
          <>
            <ul className={`${rowsClass} mt-4`}>
              {query.data.slice(0, limit).map((endpoint) => (
                <EndpointSource
                  key={endpoint.id}
                  endpoint={endpoint}
                  workspaceId={workspaceId}
                />
              ))}
            </ul>
            {query.data.length > limit ? (
              <Button
                className="mt-4"
                onClick={() => setLimit((current) => current + STEP)}
              >
                Show more ({query.data.length - limit} left)
              </Button>
            ) : null}
          </>
        )
      ) : (
        <p role={query.isError ? "alert" : "status"} className="mt-4">
          {query.isError ? describeError(query.error) : "Loading…"}
        </p>
      )}
    </section>
  );
}

function EndpointSource({
  endpoint: { id, name },
  workspaceId
}: {
  endpoint: Endpoint;
  workspaceId: string;
}) {
  const query = useQuery(deploymentSourcesQuery(workspaceId, String(id)));
  const source = query.data?.find(({ retiredAt }) => retiredAt === null);

  return (
    <li className="border-b border-line">
      <Link
        to="/w/$workspaceId/endpoints/$endpointId"
        params={{ workspaceId, endpointId: String(id) }}
        className="-mx-3 grid gap-x-8 gap-y-1 items-center rounded px-3 py-4 wrap-anywhere hover:bg-hover md:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1.6fr)]"
      >
        <span className="font-medium">{name}</span>
        <span
          aria-hidden
          className={clsx(
            "hidden border-t-[3px] md:block",
            source ? "trail-lit border-trail" : "border-dotted border-line-strong"
          )}
        />
        {source ? (
          <span>
            <span className="block">{source.repositoryFullName}</span>
            <span className="block text-sm text-ink-soft">
              {source.productionWorkflowPath ?? "No production workflow"}
            </span>
          </span>
        ) : (
          <span className="text-ink-soft">
            {query.data
              ? "No repository linked"
              : query.isError
                ? "Its source couldn’t load"
                : "Loading…"}
          </span>
        )}
      </Link>
    </li>
  );
}
