import { toast } from "sonner";

import { describeError } from "../../api/client";
import { useSignIn } from "../../auth/use-sign-in";
import { Button } from "../../ui/button";
import { GitHubMark } from "../../ui/github-mark";
import { Logo } from "../../ui/logo";
import { Teeth } from "../../ui/teeth";
import { Example } from "./example";
import { Excuses } from "./excuses";
import { Hero } from "./hero";
import { Lineup } from "./lineup";

export function LandingPage() {
  return (
    <div data-theme="light" className="bg-surface text-ink">
      <title>Commitopsy – We keep the receipts</title>
      <header className="wall sticky top-0 z-20">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 md:px-8">
          <Logo />
          <SignIn label="Sign in" />
        </div>
      </header>
      <main>
        <div className="wall">
          <Hero>
            <Excuses />
            <h1 className="poster text-poster">
              <span className="block">Production broke.</span>{" "}
              <span className="block">We kept the receipts.</span>
            </h1>
            <p className="mt-6 max-w-md text-lg text-pretty text-ink-soft">
              Every commit, workflow run and deployment from the fifteen minutes
              before your service failed, itemised.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
              <SignIn label="Sign in with GitHub" primary />
              <a
                href="#suspects"
                className="hidden rounded py-2 font-medium underline decoration-line-strong sm:block underline-offset-4 hover:decoration-ink"
              >
                Question the suspects
              </a>
            </div>
          </Hero>
        </div>
        <Lineup />
        <Example />
        <Setup />
        <section className="wall">
          <Teeth className="bg-[#f7f6f9]" />
          <div className="mx-auto max-w-7xl px-4 py-24 md:px-8 md:py-36">
            <h2 className="poster text-poster">
              <span className="block font-hand text-[1.05em] font-normal tracking-normal">
                “Nobody touched it.”
              </span>{" "}
              <span className="block">The receipt disagrees.</span>
            </h2>
            <div className="mt-10">
              <SignIn label="Sign in with GitHub" primary />
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function SignIn({ label, primary }: { label: string; primary?: boolean }) {
  const signIn = useSignIn("/");

  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      className={primary ? "md:min-h-12 md:px-6" : undefined}
      pending={signIn.leaving}
      onClick={() =>
        signIn.mutate(undefined, {
          onError: (error) => toast.error(describeError(error))
        })
      }
    >
      {primary ? <GitHubMark /> : null}
      {signIn.leaving ? "Opening GitHub…" : label}
    </Button>
  );
}

const SETUP = [
  {
    title: "Add an address to watch",
    text: "Commitopsy checks it on the schedule you choose, and opens an incident when it keeps failing."
  },
  {
    title: "Connect its repository",
    text: "You choose on GitHub which repositories Commitopsy can see."
  },
  {
    title: "Pick the workflow that deploys it",
    text: "When a check fails, the runs, deployments and commits around it are already lined up."
  }
];

function Setup() {
  return (
    <section
      aria-labelledby="setup-title"
      className="mx-auto grid max-w-7xl gap-x-16 gap-y-12 px-4 py-24 md:px-8 md:py-32 lg:grid-cols-2"
    >
      <h2 id="setup-title" className="poster max-w-[9ch] text-hero">
        Set it up before you need it
      </h2>
      <ol className="space-y-10">
        {SETUP.map(({ title, text }, index) => (
          <li key={title} className="grid grid-cols-[2.5rem_1fr]">
            <span aria-hidden className="poster text-title">
              {index + 1}
            </span>
            <div>
              <h3 className="text-lg font-semibold">{title}</h3>
              <p className="mt-1 max-w-md text-ink-soft">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
