import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

import { ApiError, requestJson } from "./client";
import {
  deploymentSourceSchema,
  deploymentSourcesSchema,
  endpointSchema,
  endpointsSchema,
  githubCatalogSchema,
  githubConnectSchema,
  healthHistorySchema,
  incidentsSchema,
  investigationSchema,
  meSchema,
  redirectSchema,
  repositorySyncSchema,
  signOutSchema,
  workflowsSchema,
  workspacesSchema
} from "./contracts";

const workspacePath = (workspaceId: string) =>
  `/api/workspaces/${encodeURIComponent(workspaceId)}`;

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async ({ signal }) =>
    (await requestJson("/api/me", meSchema, { signal })).user,
  staleTime: Infinity
});

export const workspacesQuery = queryOptions({
  queryKey: ["workspaces"],
  queryFn: async ({ signal }) =>
    (await requestJson("/api/workspaces", workspacesSchema, { signal }))
      .workspaces,
  staleTime: 5 * 60_000
});

export const endpointsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "endpoints"],
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `${workspacePath(workspaceId)}/endpoints`,
          endpointsSchema,
          { signal }
        )
      ).endpoints
  });

const endpointPath = (workspaceId: string, endpointId: string | number) =>
  `${workspacePath(workspaceId)}/endpoints/${encodeURIComponent(endpointId)}`;

export const endpointQuery = (workspaceId: string, endpointId: string) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "endpoints", endpointId],
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          endpointPath(workspaceId, endpointId),
          endpointSchema,
          { signal }
        )
      ).endpoint
  });

/** The latest checks, newest first. */
export const latestHealthQuery = (
  workspaceId: string,
  endpointId: string,
  limit: number
) =>
  queryOptions({
    queryKey: [
      "workspace",
      workspaceId,
      "endpoints",
      endpointId,
      "health",
      limit
    ],
    queryFn: ({ signal }) =>
      requestJson(
        `${endpointPath(workspaceId, endpointId)}/health-history?limit=${limit}`,
        healthHistorySchema,
        { signal }
      ),
    // A new endpoint gets its first result within seconds.
    refetchInterval: ({ state }) =>
      state.data?.healthChecks.length === 0 ? 5_000 : 30_000
  });

/** The whole history, newest first, a page at a time. */
export const healthHistoryQuery = (workspaceId: string, endpointId: string) =>
  infiniteQueryOptions({
    queryKey: ["workspace", workspaceId, "endpoints", endpointId, "history"],
    queryFn: ({ signal, pageParam }) =>
      requestJson(
        `${endpointPath(workspaceId, endpointId)}/health-history?limit=100${
          pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""
        }`,
        healthHistorySchema,
        { signal }
      ),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor
  });

export const deploymentSourcesQuery = (
  workspaceId: string,
  endpointId: string
) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "endpoints", endpointId, "sources"],
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `${endpointPath(workspaceId, endpointId)}/deployment-sources`,
          deploymentSourcesSchema,
          { signal }
        )
      ).deploymentSources
  });

/** Asks GitHub, through the API, for a repository's workflows. */
export const workflowsQuery = (
  workspaceId: string,
  installationId: string,
  repositoryId: string
) =>
  queryOptions({
    queryKey: [
      "workspace",
      workspaceId,
      "workflows",
      installationId,
      repositoryId
    ],
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `${workspacePath(workspaceId)}/github-app/repositories/${encodeURIComponent(repositoryId)}/workflows?installationId=${encodeURIComponent(installationId)}`,
          workflowsSchema,
          { signal }
        )
      ).workflows
  });

export const createEndpoint = async (
  workspaceId: string,
  body: { name: string; url: string; intervalSeconds: number }
) =>
  (
    await requestJson(`${workspacePath(workspaceId)}/endpoints`, endpointSchema, {
      method: "POST",
      body
    })
  ).endpoint;

export const updateEndpoint = async (
  workspaceId: string,
  endpointId: number,
  body: { name?: string; intervalSeconds?: number; enabled?: boolean }
) =>
  (
    await requestJson(endpointPath(workspaceId, endpointId), endpointSchema, {
      method: "PATCH",
      body
    })
  ).endpoint;

export const setDeploymentSource = (
  workspaceId: string,
  endpointId: number,
  body: {
    installationId: string;
    repositoryId: string;
    environment: string;
    productionWorkflowId: string;
  }
) =>
  requestJson(
    `${endpointPath(workspaceId, endpointId)}/deployment-source`,
    deploymentSourceSchema,
    { method: "PUT", body }
  );

export const removeDeploymentSource = (
  workspaceId: string,
  endpointId: number
) =>
  requestJson(
    `${endpointPath(workspaceId, endpointId)}/deployment-source`,
    deploymentSourceSchema,
    { method: "DELETE" }
  );

export const recentIncidentsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "incidents", "recent"],
    queryFn: ({ signal }) =>
      requestJson(
        `${workspacePath(workspaceId)}/incidents?limit=100`,
        incidentsSchema,
        { signal }
      ),
    refetchInterval: 30_000
  });

export const incidentsQuery = (workspaceId: string) =>
  infiniteQueryOptions({
    queryKey: ["workspace", workspaceId, "incidents", "list"],
    queryFn: ({ signal, pageParam }) =>
      requestJson(
        `${workspacePath(workspaceId)}/incidents?limit=30${
          pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""
        }`,
        incidentsSchema,
        { signal }
      ),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor
  });

export const investigationQuery = (workspaceId: string, incidentId: string) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "incidents", incidentId],
    queryFn: async ({ signal }) =>
      (
        await requestJson(
          `${workspacePath(workspaceId)}/incidents/${encodeURIComponent(incidentId)}/investigation`,
          investigationSchema,
          { signal }
        )
      ).investigation,
    // An open incident still gains health checks. A resolved one only
    // changes if GitHub delivers a late event.
    refetchInterval: ({ state }) =>
      state.data?.incident.status === "open" ? 30_000 : false
  });

/** Resolves to null when this server has no GitHub App configured. */
export const githubCatalogQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: ["workspace", workspaceId, "github"],
    queryFn: async ({ signal }) => {
      try {
        return (
          await requestJson(
            `${workspacePath(workspaceId)}/github-app/repositories`,
            githubCatalogSchema,
            { signal }
          )
        ).installations;
      } catch (error) {
        // Without the GitHub App the route itself does not exist.
        if (error instanceof ApiError && error.code === "not_found") {
          return null;
        }
        throw error;
      }
    }
  });

/** Reloads an installation's repository list from GitHub. */
export const syncRepositories = (workspaceId: string, installationId: string) =>
  requestJson(
    `${workspacePath(workspaceId)}/github-app/repositories/sync`,
    repositorySyncSchema,
    { method: "POST", body: { installationId } }
  );

/** Returns the GitHub page where the installation continues. */
export const startGithubConnection = async (workspaceId: string) =>
  (
    await requestJson(
      `${workspacePath(workspaceId)}/github-app/connect`,
      githubConnectSchema,
      { method: "POST" }
    )
  ).authorizationUrl;

/** Returns the GitHub page where sign-in continues. */
export const startSignIn = async (returnTo: string) =>
  (
    await requestJson("/api/auth/sign-in/social", redirectSchema, {
      method: "POST",
      body: {
        provider: "github",
        callbackURL: returnTo,
        errorCallbackURL: "/sign-in"
      }
    })
  ).url;

export const signOut = () =>
  requestJson("/api/auth/sign-out", signOutSchema, {
    method: "POST",
    body: {}
  });
