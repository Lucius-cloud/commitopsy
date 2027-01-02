import { Link } from "@tanstack/react-router";

import { describeError } from "../api/client";
import { useSignIn } from "../auth/use-sign-in";
import { Button } from "../ui/button";
import { GitHubMark } from "../ui/github-mark";
import { Logo } from "../ui/logo";
import { Barcode } from "../paper/receipt";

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
    <main className="bottle min-h-dvh px-4">
      <title>Sign in – Commitopsy</title>
      {/* A slip of paper that hangs from the top of the screen. */}
      <div data-theme="light" className="feed paper-shadow mx-auto max-w-sm">
        <div className="torn flex flex-col bg-paper px-6 pt-[14vh] pb-12 text-ink md:px-8">
          <Link to="/" className="self-center rounded">
            <Logo />
          </Link>
          <Cut />
          <h1 className="poster text-hero">Sign in</h1>
          <p role="status" className="mt-4 font-print">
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
          <Cut />
          <Barcode value="C0DE" className="h-14 w-full" />
          <p className="mt-4 text-center font-print text-sm text-balance">
            No password. One less thing to leak.
          </p>
        </div>
      </div>
    </main>
  );
}

const Cut = () => (
  <div aria-hidden className="my-7 border-t-2 border-dashed border-ink/50" />
);
