import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import type { Endpoint, Workspace } from "../../api/contracts";
import {
  deploymentSourcesQuery,
  githubCatalogQuery,
  removeDeploymentSource
} from "../../api/queries";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Fact, Facts } from "../../ui/facts";
import { panelClass, panelInset } from "../../ui/page";
import { dateTime } from "../../ui/time";
import { repositoryChoices, SourceForm } from "./source-form";

export function SourceSection({
  workspace,
  endpoint
}: {
  workspace: Workspace;
  endpoint: Endpoint;
}) {
  const canManage = workspace.role !== "member";
  const queryClient = useQueryClient();
  const sources = useQuery(
    deploymentSourcesQuery(workspace.id, String(endpoint.id))
  );
  const github = useQuery({
    ...githubCatalogQuery(workspace.id),
    enabled: canManage
  });
  const [dialog, setDialog] = useState<"edit" | "remove" | null>(null);
  const close = () => setDialog(null);

  const remove = useMutation({
    mutationFn: () => removeDeploymentSource(workspace.id, endpoint.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspace.id, "endpoints", String(endpoint.id)]
      });
      close();
      toast.success("The deployment source was removed.");
    }
  });

  const current = sources.data?.find(({ retiredAt }) => retiredAt === null);
  const past =
    sources.data?.filter(({ retiredAt }) => retiredAt !== null).reverse() ?? [];
  const repositories = repositoryChoices(github.data ?? []);

  return (
    <section
      aria-labelledby="source-title"
      className={`${panelClass} ${panelInset} py-6`}
    >
      <h2 id="source-title" className="text-lg font-semibold">
        Deployment source
      </h2>
      <p className="mt-1 max-w-2xl text-ink-soft">
        Where changes to this service come from. Incidents are compared with
        this repository’s deployments and workflow runs.
      </p>

      {sources.data ? (
        <>
          {current ? (
            <Facts narrow>
              <Fact name="Repository">{current.repositoryFullName}</Fact>
              <Fact name="Production workflow">
                {current.productionWorkflowPath ?? "Not chosen"}
              </Fact>
              <Fact name="Environment">{current.environment}</Fact>
              <Fact name="In use since">{dateTime(current.createdAt)}</Fact>
            </Facts>
          ) : (
            <p className="mt-4 font-medium">
              None. Incidents here can’t be compared with changes.
            </p>
          )}

          {!canManage ? (
            current ? null : (
              <p className="mt-2 text-ink-soft">
                Ask a workspace owner or admin to choose one.
              </p>
            )
          ) : github.isError ? (
            <div role="alert" className="mt-5">
              <p>Your repositories couldn’t load. {describeError(github.error)}</p>
              <Button
                className="mt-3"
                pending={github.isFetching}
                onClick={() => void github.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : github.isPending ? null : (
            <>
              {repositories.length === 0 ? (
                <p className="mt-4 text-ink-soft">
                  {github.data === null
                    ? "GitHub isn’t set up on this server."
                    : "No GitHub repositories are available. "}
                  {github.data ? (
                    <Link
                      to="/w/$workspaceId/github"
                      params={{ workspaceId: workspace.id }}
                      className="rounded text-ink underline underline-offset-4"
                    >
                      Check the GitHub connection
                    </Link>
                  ) : null}
                </p>
              ) : null}
              <div className="mt-5 flex flex-wrap gap-3">
                {repositories.length > 0 ? (
                  <Button
                    variant={current ? "secondary" : "primary"}
                    onClick={() => setDialog("edit")}
                  >
                    {current ? "Change source" : "Choose source"}
                  </Button>
                ) : null}
                {current ? (
                  <Button onClick={() => setDialog("remove")}>
                    Remove source
                  </Button>
                ) : null}
              </div>
            </>
          )}

          {past.length > 0 ? (
            <details className="mt-6">
              <summary className="cursor-pointer rounded py-2 font-medium">
                Earlier sources ({past.length})
              </summary>
              <ul className="mt-1">
                {past.map((source) => (
                  <li key={source.id} className="py-2 wrap-anywhere">
                    {source.repositoryFullName},{" "}
                    {source.productionWorkflowPath ?? "no workflow"},{" "}
                    {source.environment}
                    <span className="block text-sm text-ink-soft">
                      {dateTime(source.createdAt)} to{" "}
                      {source.retiredAt ? dateTime(source.retiredAt) : "now"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : sources.isError ? (
        <div role="alert" className="mt-4">
          <p>{describeError(sources.error)}</p>
          <Button
            className="mt-3"
            pending={sources.isFetching}
            onClick={() => void sources.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : (
        <p className="mt-4 text-ink-soft">Loading…</p>
      )}

      <Dialog
        open={dialog === "edit"}
        onClose={close}
        title={current ? "Change deployment source" : "Choose deployment source"}
        description="This applies from now on. Earlier incidents keep the source they had."
      >
        <SourceForm
          workspaceId={workspace.id}
          endpointId={endpoint.id}
          current={current}
          repositories={repositories}
          onCancel={close}
          onSaved={() => {
            close();
            toast.success("The deployment source was saved.");
          }}
        />
      </Dialog>

      <Dialog
        open={dialog === "remove"}
        onClose={close}
        title="Remove this deployment source?"
        description={`New incidents on ${endpoint.name} won’t be compared with changes. Earlier incidents keep their evidence, and you can choose a source again later.`}
      >
        {remove.isError ? (
          <p role="alert" className="mb-4 text-fail">
            {describeError(remove.error)}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button onClick={close}>Keep source</Button>
          <Button
            variant="primary"
            pending={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? "Removing…" : "Remove source"}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
