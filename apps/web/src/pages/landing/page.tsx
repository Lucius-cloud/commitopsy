import { toast } from "sonner";

import { describeError } from "../../api/client";
import { useSignIn } from "../../auth/use-sign-in";
import { Button } from "../../ui/button";
import { GitHubMark } from "../../ui/github-mark";
import { Logo } from "../../ui/logo";
import { Moving } from "../../ui/motion";
import { Teeth } from "../../ui/teeth";
import { Example } from "./example";
import { Excuses } from "./excuses";
import { Journey } from "./journey";
import { Lineup } from "./lineup";
import { StampingWall } from "./stamping";

export function LandingPage() {
  return (
    <Moving>
      <div data-theme="light" className="bg-surface text-ink">
        <title>Commitopsy – We keep the receipts</title>
        {/* It floats, so that the town begins at the top of the screen. */}
        <header className="bottle sticky top-3 z-20 mx-auto mt-3 -mb-[4.25rem] flex h-14 w-[calc(100%-1.5rem)] max-w-7xl items-center justify-between rounded-xl border border-line pr-1.5 pl-4 shadow-float md:pl-5">
          <Logo />
          <SignIn label="Sign in" />
        </header>
        <main>
          <Journey>
            {(next) => (
              <>
                <Excuses />
                <h1 className="poster text-poster">
                  <span className="block">Production broke.</span>{" "}
                  <span className="block">
                    <span className="whitespace-nowrap">We kept the</span>{" "}
                    receipts.
                  </span>
                </h1>
                <p className="mt-6 max-w-md text-lg text-pretty">
                  Every commit, workflow run and deployment from the fifteen
                  minutes before your service failed, itemised.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
                  <SignIn label="Sign in with GitHub" primary />
                  <button
                    type="button"
                    onClick={next}
                    className="hidden min-h-11 rounded font-medium underline decoration-line-strong underline-offset-4 hover:decoration-ink sm:block"
                  >
                    Follow the receipt
                  </button>
                </div>
              </>
            )}
          </Journey>
          <Lineup />
          <Example />
          <Setup />
          <section className="bottle">
            <Teeth className="bg-surface" />
            <StampingWall>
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
            </StampingWall>
          </section>
        </main>
      </div>
    </Moving>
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
    admits: "Admit one address",
    title: "Add an address to watch",
    text: "Commitopsy checks it on the schedule you choose, and opens an incident when it keeps failing."
  },
  {
    admits: "Admit one repository",
    title: "Connect its repository",
    text: "You choose on GitHub which repositories Commitopsy can see."
  },
  {
    admits: "Admit one workflow",
    title: "Pick the workflow that deploys it",
    text: "When a check fails, the runs, deployments and commits around it are already lined up."
  }
];

/** Three tickets from one roll, still joined, because the order matters. */
function Setup() {
  return (
    <section aria-labelledby="setup-title" className="overflow-clip">
      <div className="mx-auto max-w-7xl px-4 pt-4 pb-24 md:px-8 md:pb-32">
        <h2 id="setup-title" className="poster max-w-[14ch] text-poster">
          Set it up before you need it
        </h2>
        <p className="mt-5 max-w-xl text-lg text-pretty text-ink-soft">
          Short on time? Take the first ticket. An address is enough to open a
          case.
        </p>
        <ol className="paper-shadow mt-14 grid lg:grid-cols-3">
          {SETUP.map(({ admits, title, text }, index) => (
            <li
              key={title}
              className="ticket bottle flex flex-col border-dashed border-line/60 p-6 not-last:border-b-2 md:p-9 lg:min-h-84 lg:not-last:border-r-2 lg:not-last:border-b-0"
            >
              <div className="flex items-start justify-between gap-3">
                <span aria-hidden className="poster text-poster leading-[0.8]">
                  {index + 1}
                </span>
                <span
                  aria-hidden
                  className="rounded-sm border-2 border-line px-2 py-1 font-print text-sm"
                >
                  {admits}
                </span>
              </div>
              <div className="mt-auto pt-10 md:pt-14 lg:min-h-42">
                <h3 className="text-xl font-semibold text-balance">{title}</h3>
                <p className="mt-2 text-pretty text-ink-soft">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
