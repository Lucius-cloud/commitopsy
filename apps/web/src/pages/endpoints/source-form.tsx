import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { ApiError, describeError } from "../../api/client";
import type { DeploymentSource, GithubInstallation } from "../../api/contracts";
import { setDeploymentSource, workflowsQuery } from "../../api/queries";
import { Button } from "../../ui/button";
import { Combobox, type Choice } from "../../ui/combobox";
import { Field, focusFirstError, inputClass } from "../../ui/field";
import { describeSourceRefusal } from "./model";

interface RepositoryChoice extends Choice {
  installationId: string;
  repositoryId: string;
}

/** Repositories that the API accepts as a deployment source. */
export const repositoryChoices = (
  installations: GithubInstallation[]
): RepositoryChoice[] =>
  installations
    .filter(({ status }) => status === "active")
    .flatMap(({ installationId, repositories }) =>
      repositories
        .filter(({ archived, disabled }) => !archived && !disabled)
        .map(({ repositoryId, fullName }) => ({
          value: `${installationId}/${repositoryId}`,
          label: fullName,
          installationId,
          repositoryId
        }))
    )
    .sort((left, right) => left.label.localeCompare(right.label));

const explain = (error: unknown) =>
  (error instanceof ApiError && describeSourceRefusal(error.code)) ||
  describeError(error);

export function SourceForm({
  workspaceId,
  endpointId,
  current,
  repositories,
  onSaved,
  onCancel
}: {
  workspaceId: string;
  endpointId: number;
  current: DeploymentSource | undefined;
  repositories: RepositoryChoice[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [repository, setRepository] = useState<RepositoryChoice | null>(
    () =>
      repositories.find(
        ({ repositoryId }) => repositoryId === current?.repositoryId
      ) ?? null
  );
  const [chosen, setChosen] = useState(current?.productionWorkflowId ?? "");
  const [environment, setEnvironment] = useState(
    current?.environment ?? "production"
  );
  const [submitted, setSubmitted] = useState(false);

  const workflows = useQuery({
    ...workflowsQuery(
      workspaceId,
      repository?.installationId ?? "",
      repository?.repositoryId ?? ""
    ),
    enabled: repository !== null
  });
  const active =
    workflows.data?.filter(({ state }) => state === "active") ?? [];
  const workflow =
    active.find(({ id }) => id === chosen) ??
    (active.length === 1 ? active[0] : undefined);

  const save = useMutation({
    mutationFn: (body: Parameters<typeof setDeploymentSource>[2]) =>
      setDeploymentSource(workspaceId, endpointId, body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace", workspaceId, "endpoints", String(endpointId)]
      });
      onSaved();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    setSubmitted(true);

    if (!repository || !workflow || !environment.trim()) {
      focusFirstError(event.currentTarget);
      return;
    }

    save.mutate({
      installationId: repository.installationId,
      repositoryId: repository.repositoryId,
      environment: environment.trim(),
      productionWorkflowId: workflow.id
    });
  };

  return (
    <form noValidate onSubmit={submit} className="space-y-5">
      <Field
        label="Repository"
        error={submitted && !repository ? "Choose a repository." : undefined}
      >
        {(control) => (
          <Combobox
            control={control}
            choices={repositories}
            value={repository}
            onChange={(choice) => {
              setRepository(choice as RepositoryChoice | null);
              setChosen("");
              save.reset();
            }}
            placeholder="Search repositories"
            empty="No repository matches."
          />
        )}
      </Field>

      <Field
        label="Production workflow"
        hint="The GitHub Actions workflow that deploys to production."
        error={
          workflows.isError
            ? explain(workflows.error)
            : repository && workflows.data && active.length === 0
              ? "This repository has no active workflows."
              : submitted && repository && workflows.data && !workflow
                ? "Choose a workflow."
                : undefined
        }
      >
        {(control) => (
          <select
            {...control}
            className={`${inputClass} disabled:opacity-60`}
            disabled={active.length === 0}
            value={workflow?.id ?? ""}
            onChange={(event) => {
              setChosen(event.target.value);
              save.reset();
            }}
          >
            <option value="" disabled>
              {!repository
                ? "Choose a repository first"
                : workflows.isFetching && !workflows.data
                  ? "Loading from GitHub…"
                  : "Choose a workflow"}
            </option>
            {active.map(({ id, name, path }) => (
              <option key={id} value={id}>
                {name && name !== path ? `${name} (${path})` : path}
              </option>
            ))}
          </select>
        )}
      </Field>
      {workflows.isError ? (
        <Button
          pending={workflows.isFetching}
          onClick={() => void workflows.refetch()}
        >
          Load workflows again
        </Button>
      ) : null}

      <Field
        label="Environment"
        hint="Exactly as it’s named on GitHub, including capitals."
        error={
          submitted && !environment.trim() ? "Enter an environment." : undefined
        }
      >
        {(control) => (
          <input
            {...control}
            className={inputClass}
            value={environment}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setEnvironment(event.target.value)}
          />
        )}
      </Field>

      {save.isError ? (
        <p role="alert" className="text-fail">
          {explain(save.error)}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" pending={save.isPending}>
          {save.isPending ? "Saving…" : "Save source"}
        </Button>
      </div>
    </form>
  );
}
