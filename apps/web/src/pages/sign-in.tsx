import { Link } from "@tanstack/react-router";

import { describeError } from "../api/client";
import { useSignIn } from "../auth/use-sign-in";
import { Button } from "../ui/button";
import { GitHubMark } from "../ui/github-mark";
import { Logo } from "../ui/logo";

/**
 * Only for people on their way somewhere: a link into a workspace, a session
 * that ended, or a sign-in that failed. Everyone else signs in from the
 * public page.
 */
export function SignInPage({
  returnTo,
  expired,
  failed
}: {
  returnTo: string;
  expired: boolean;
  failed: boolean;
}) {
  const signIn = useSignIn(returnTo);

  const notice = signIn.isError
    ? describeError(signIn.error)
    : failed
      ? "GitHub sign-in didn’t finish. Try again."
      : expired
        ? "Your session ended. Sign in to pick up where you left off."
        : "Use the GitHub account you work with.";

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 pt-8 pb-[14vh]">
      <title>Sign in – Commitopsy</title>
      <Link to="/" className="self-start rounded">
        <Logo />
      </Link>
      <h1 className="mt-10 text-title font-semibold">Sign in</h1>
      <p role="status" className="mt-2 text-ink-soft">
        {notice}
      </p>
      <Button
        variant="primary"
        className="mt-8 md:min-h-12"
        pending={signIn.leaving}
        onClick={() => signIn.mutate()}
      >
        <GitHubMark />
        {signIn.leaving ? "Opening GitHub…" : "Sign in with GitHub"}
      </Button>
    </main>
  );
}
