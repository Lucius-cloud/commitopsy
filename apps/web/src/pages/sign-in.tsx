import { describeError } from "../api/client";
import { useSignIn } from "../auth/use-sign-in";
import { Button } from "../ui/button";
import { Logo } from "../ui/logo";
import { TrailDiagram } from "../ui/trail-diagram";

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
        : null;

  return (
    <div data-theme="dark" className="bg-surface text-ink">
      <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 md:px-8">
        <title>Sign in – Commitopsy</title>
        <header className="flex h-20 items-center">
          <Logo />
        </header>
        <main className="grid flex-1 items-center gap-12 py-10 lg:grid-cols-[5fr_6fr] lg:gap-16">
          <div>
            <h1 className="text-display font-bold tracking-tight">
              Every outage leaves a trail.
            </h1>
            <p className="mt-6 max-w-md text-lg text-ink-soft">
              Find what changed before your deployment broke, and see how far the
              evidence really goes.
            </p>
            <div role="status" className="mt-8 max-w-md">
              {notice ? <p className="border-l-2 border-trail pl-3">{notice}</p> : null}
            </div>
            <Button
              variant="primary"
              className="mt-4"
              pending={signIn.leaving}
              onClick={() => signIn.mutate()}
            >
              {signIn.leaving ? "Opening GitHub…" : "Sign in with GitHub"}
            </Button>
          </div>
          <div className="rounded-2xl border border-line bg-raised p-5 shadow-stage md:p-8">
            <TrailDiagram />
          </div>
        </main>
      </div>
    </div>
  );
}
