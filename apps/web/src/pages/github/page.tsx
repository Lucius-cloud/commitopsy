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
import {
  Button,
  controlClass,
  primaryClass,
  secondaryClass
} from "../../ui/button";
import { Fact, Facts } from "../../ui/facts";
import { Field, inputClass } from "../../ui/field";
import {
  afterTop,
  PageHeader,
  PageTop,
  rowsClass,
  Section
} from "../../ui/page";
import { dateTime } from "../../ui/time";
import { Comparison } from "./comparison";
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
      <PageTop>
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
      </PageTop>

      <div className={afterTop}>
        {installations === undefined ? (
          query.isError ? (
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
            <p role="status" className="pt-10 text-ink-soft">
              Loading…
            </p>
          )
        ) : installations === null ? (
          <>
            <Empty title="GitHub isn’t set up on this server">
              Whoever runs this server needs to configure the GitHub App before
              a workspace can connect.
            </Empty>
            <Comparison />
          </>
        ) : installations.length === 0 ? (
          <>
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
            <Comparison />
          </>
        ) : (
          <>
            <EndpointSources workspaceId={workspace.id} canManage={canManage} />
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
    </div>
  );
}

const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="border-t border-line py-10 md:py-14">
    <p className="text-xl font-semibold">{title}</p>
    <div className="mt-2 max-w-xl text-lg text-ink-soft">{children}</div>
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
    <Section
      id={titleId}
      title={accountLogin}
      note={
        repositoriesSyncedAt
          ? `Repositories last refreshed ${dateTime(repositoriesSyncedAt)}.`
          : "Its repositories haven’t been loaded yet."
      }
      aside={
        canManage && status !== "removed" ? (
          <>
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
          </>
        ) : null
      }
    >
      {problem ? <p className="mb-6 max-w-2xl">{problem}</p> : null}
      {sync.isError ? (
        <p role="alert" className="mb-6 max-w-2xl">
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
    </Section>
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
              status === "active" &&
              !repository.archived &&
              !repository.disabled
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
          <span className="text-lg font-semibold wrap-anywhere">
            {fullName}
          </span>{" "}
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

function EndpointSources({
  workspaceId,
  canManage
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const query = useQuery(endpointsQuery(workspaceId));
  const [limit, setLimit] = useState(STEP);
  const shown = query.data?.slice(0, limit) ?? [];
  const sources = useQueries({
    queries: shown.map(({ id }) =>
      deploymentSourcesQuery(workspaceId, String(id))
    )
  });
  // The one thing left to do here, if any.
  const unlinked = shown.find((_, index) =>
    sources[index]?.data?.every(({ retiredAt }) => retiredAt !== null)
  );

  return (
    <Section
      id="usage-title"
      title="What each endpoint is compared with"
      note="A solid line means a repository is linked. A dotted one means there is nothing to compare its incidents with. Open an endpoint to change it."
      aside={
        canManage && unlinked ? (
          <Link
            to="/w/$workspaceId/endpoints/$endpointId"
            params={{ workspaceId, endpointId: String(unlinked.id) }}
            hash="source-title"
            className={`${controlClass} ${primaryClass}`}
          >
            Link {shown.length === 1 ? "it to a repository" : "the next one"}
          </Link>
        ) : null
      }
    >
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
            <ul className={rowsClass}>
              {shown.map((endpoint) => (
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
    </Section>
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
        className="-mx-4 grid items-center gap-x-8 gap-y-1 rounded-lg px-4 py-6 wrap-anywhere hover:bg-hover md:grid-cols-[minmax(0,1fr)_minmax(6rem,14rem)_minmax(0,1.3fr)]"
      >
        <span className="text-lg font-semibold">{name}</span>
        <span
          aria-hidden
          className={clsx(
            "relative hidden border-t-[3px] md:block",
            source
              ? "border-trail before:absolute before:-top-2 before:left-0 before:size-3 before:rounded-full before:bg-trail after:absolute after:-top-2 after:right-0 after:size-3 after:rounded-full after:bg-trail"
              : "border-dotted border-line-strong"
          )}
        />
        {source ? (
          <span>
            <span className="block text-lg font-semibold">
              {source.repositoryFullName}
            </span>
            <span className="block font-mono text-sm text-ink-soft">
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
