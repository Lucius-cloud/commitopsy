import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import { startGithubConnection } from "../../api/queries";
import { Button } from "../../ui/button";
import { rememberWorkspace } from "./model";

/** Leaves for GitHub, where the person chooses an account to connect. */
export function ConnectButton({
  workspaceId,
  another = false
}: {
  workspaceId: string;
  /** True when the workspace already has a connection. */
  another?: boolean;
}) {
  const connect = useMutation({
    mutationFn: () => startGithubConnection(workspaceId),
    onSuccess: (url) => {
      rememberWorkspace(workspaceId);
      window.location.assign(url);
    },
    onError: (error) => toast.error(describeError(error))
  });
  const leaving = connect.isPending || connect.isSuccess;

  return (
    <Button
      variant={another ? "secondary" : "primary"}
      data-guide="connect-github"
      pending={leaving}
      onClick={() => connect.mutate()}
    >
      {leaving
        ? "Opening GitHub…"
        : another
          ? "Connect another account"
          : "Connect GitHub"}
    </Button>
  );
}
