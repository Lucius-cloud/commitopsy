import { useQueries } from "@tanstack/react-query";

import type { Endpoint, GithubInstallation, Workspace } from "../api/contracts";
import { deploymentSourcesQuery } from "../api/queries";

export interface Setup {
  watching: boolean;
  connected: boolean;
  linked: boolean;
  /** An endpoint without a deployment source, a real one if there is one. */
  unlinked: number | null;
}

/**
 * How far a workspace is, read from what it has recorded. Null while that is
 * unknown, and for people who can't change it.
 */
export function useSetup(
  workspace: Workspace,
  endpoints: Endpoint[] | undefined,
  installations: GithubInstallation[] | null | undefined,
  enabled = true
): Setup | null {
  const connected = !!installations?.some(({ status }) => status === "active");
  const relevant = workspace.role !== "member" && connected;

  const sources = useQueries({
    queries: (relevant ? (endpoints ?? []) : []).map(({ id }) => ({
      ...deploymentSourcesQuery(workspace.id, String(id)),
      enabled
    }))
  });

  if (
    workspace.role === "member" ||
    !endpoints ||
    installations === undefined
  ) {
    return null;
  }

  const has = endpoints.map((_, index) =>
    sources[index]?.data?.some(({ retiredAt }) => retiredAt === null)
  );
  const linked = has.includes(true);
  if (!linked && sources.some(({ data }) => !data)) return null;

  const free = endpoints.filter((_, index) => !has[index]);
  const real = free.find(
    ({ url }) => !TEST_ADDRESSES.some((test) => test.url === url)
  );
  return {
    watching: endpoints.length > 0,
    connected,
    linked,
    unlinked: (real ?? free[0])?.id ?? null
  };
}

export interface TestAddress {
  behavior: string;
  /** The endpoint's name. */
  name: string;
  /** As the API stores it, so an added one is recognized. */
  url: string;
  added: string;
}

/** Public pages with a known answer, for trying the product out. */
export const TEST_ADDRESSES: TestAddress[] = [
  {
    behavior: "Always healthy",
    name: "Healthy test",
    url: "https://example.com/",
    added: "Healthy test is being checked. Expect nothing. That’s the point."
  },
  {
    behavior: "Always fails",
    name: "Broken test",
    url: "https://httpbin.org/status/503",
    added: "Broken test is being checked. Its incident opens in about a minute."
  },
  {
    behavior: "Fails at random",
    name: "Flaky test",
    url: "https://httpbin.org/status/200,503",
    added: "Flaky test is being checked. You’ve worked with one of these."
  }
];
