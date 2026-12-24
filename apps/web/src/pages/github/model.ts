import { ApiError, describeError } from "../../api/client";
import type { GithubInstallation } from "../../api/contracts";

/**
 * GitHub's own page for an installation, where its repositories are chosen
 * and it can be suspended or uninstalled.
 */
export function manageUrl({
  accountLogin,
  accountType,
  installationId
}: Pick<
  GithubInstallation,
  "accountLogin" | "accountType" | "installationId"
>): string {
  const owner =
    accountType === "Organization"
      ? `organizations/${encodeURIComponent(accountLogin)}/`
      : "";

  return `https://github.com/${owner}settings/installations/${encodeURIComponent(installationId)}`;
}

/**
 * The status is what GitHub last reported, by an event or on a refresh. An
 * event can be missed, so an active connection gets no claim about now.
 */
export function describeStatus(
  status: GithubInstallation["status"]
): string | null {
  switch (status) {
    case "active":
      return null;
    case "suspended":
      return "Access is suspended on GitHub, so changes aren’t being recorded. Once it’s restored there, refresh this connection.";
    case "removed":
      return "Commitopsy was uninstalled from this account. Evidence it already recorded is kept. If you connect the account again, choose the deployment source again on each endpoint that used it.";
  }
}

const SYNC_PROBLEMS: Record<string, string> = {
  repository_sync_stale:
    "Another refresh finished first, so this one was dropped. The list shown is the newer one.",
  github_installation_not_found:
    "This connection no longer exists in this workspace.",
  github_installation_not_active:
    "GitHub says this connection is suspended or uninstalled, so its repositories weren’t refreshed.",
  github_repository_sync_failed:
    "GitHub didn’t return the repositories, so the list is unchanged. Try again in a moment."
};

export const describeSyncProblem = (error: unknown) =>
  (error instanceof ApiError && SYNC_PROBLEMS[error.code]) ||
  describeError(error);

export function filterRepositories(
  repositories: GithubInstallation["repositories"],
  search: string
) {
  const wanted = search.trim().toLowerCase();

  return repositories
    .filter(({ fullName }) => fullName.toLowerCase().includes(wanted))
    .sort((left, right) => left.fullName.localeCompare(right.fullName));
}

// The way back from GitHub carries no workspace, so it is remembered in this
// tab. It only picks a link's target; the API checks access as always.
const WORKSPACE_KEY = "commitopsy:connecting-workspace";

export function rememberWorkspace(workspaceId: string) {
  try {
    sessionStorage.setItem(WORKSPACE_KEY, workspaceId);
  } catch {
    // Storage can be blocked. The link then goes to the first workspace.
  }
}

export function rememberedWorkspace(): string | null {
  try {
    return sessionStorage.getItem(WORKSPACE_KEY);
  } catch {
    return null;
  }
}
