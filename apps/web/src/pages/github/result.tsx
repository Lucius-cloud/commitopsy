import { Link } from "@tanstack/react-router";

import { controlClass, secondaryClass } from "../../ui/button";
import { MessagePage } from "../../ui/message-page";

import { rememberedWorkspace } from "./model";

const RETRY = "Start again from your workspace.";

// Codes come from the GitHub App routes in apps/api.
const PROBLEMS: Record<string, [title: string, detail: string]> = {
  unauthorized: [
    "Sign in to finish connecting",
    "Your session ended while you were on GitHub. Sign in, then connect again."
  ],
  github_authorization_denied: [
    "GitHub wasn’t connected",
    `The authorization was cancelled on GitHub. ${RETRY}`
  ],
  invalid_or_expired_connection_state: [
    "This connection link has expired",
    `Each attempt works once and for a short time. ${RETRY}`
  ],
  workspace_permission_changed: [
    "You can’t connect GitHub here",
    "Your role in this workspace changed. Ask an owner or admin to connect it."
  ],
  github_identity_mismatch: [
    "That’s a different GitHub account",
    "Use the same GitHub account that you sign in to Commitopsy with."
  ],
  installation_not_accessible: [
    "You don’t have access to that installation",
    "Ask someone who manages it on GitHub to connect it."
  ],
  github_installation_conflict: [
    "That installation can’t be linked",
    "It may already belong to another workspace, or this workspace may already have one for that account."
  ],
  github_verification_failed: [
    "GitHub couldn’t confirm the installation",
    `Nothing was changed. ${RETRY}`
  ]
};

export function GithubConnectionPage({
  status,
  error,
  sync
}: {
  status?: string | undefined;
  error?: string | undefined;
  sync?: string | undefined;
}) {
  const connected =
    !error && (status === "connected" || status === "already_linked");

  const [title, detail] = connected
    ? [
        "GitHub is connected",
        sync === "pending"
          ? "The repository list hasn’t loaded yet, so open the GitHub page and refresh it."
          : "Your repositories are available in your workspace."
      ]
    : (PROBLEMS[error ?? ""] ?? ["GitHub wasn’t connected", RETRY]);

  const workspaceId = error === "unauthorized" ? null : rememberedWorkspace();
  const linkClass = `${controlClass} ${secondaryClass}`;

  return (
    <MessagePage
      title={title}
      action={
        workspaceId ? (
          <Link
            to="/w/$workspaceId/github"
            params={{ workspaceId }}
            className={linkClass}
          >
            Open the GitHub page
          </Link>
        ) : (
          <Link
            to={error === "unauthorized" ? "/sign-in" : "/"}
            className={linkClass}
          >
            {error === "unauthorized" ? "Sign in" : "Open workspace"}
          </Link>
        )
      }
    >
      <p>{detail}</p>
    </MessagePage>
  );
}
