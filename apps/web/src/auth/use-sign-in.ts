import { useMutation } from "@tanstack/react-query";

import { startSignIn } from "../api/queries";

/** Leaves for GitHub, and comes back to `returnTo` once signed in. */
export function useSignIn(returnTo: string) {
  const signIn = useMutation({
    mutationFn: () => startSignIn(returnTo),
    onSuccess: (url) => window.location.assign(url)
  });

  return {
    ...signIn,
    // Stays true on success, while the browser leaves for GitHub.
    leaving: signIn.isPending || signIn.isSuccess
  };
}
