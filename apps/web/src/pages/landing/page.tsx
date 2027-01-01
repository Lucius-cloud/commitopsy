import { toast } from "sonner";

import { describeError } from "../../api/client";
import { useSignIn } from "../../auth/use-sign-in";
import { Guide, Perch } from "../../guide/guide";
import { Button } from "../../ui/button";
import { GitHubMark } from "../../ui/github-mark";
import { Logo } from "../../ui/logo";
import { Teeth } from "../../ui/teeth";
import { Example } from "./example";
import { Excuses } from "./excuses";
import { Hero } from "./hero";
import { Lineup } from "./lineup";
import { StampingWall } from "./stamping";
import { Watch } from "./watch";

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
              <span className="block">
                <span className="whitespace-nowrap">We kept the</span> receipts.
              </span>
            </h1>
            <p className="mt-6 max-w-md text-lg text-pretty text-ink-soft">
              Every commit, workflow run and deployment from the fifteen minutes
              before your service failed, itemised.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
              <SignIn label="Sign in with GitHub" primary />
              <a
                href="#watch"
                className="hidden rounded py-2 font-medium underline decoration-line-strong sm:block underline-offset-4 hover:decoration-ink"
              >
                Break something first
              </a>
            </div>
          </Hero>
        </div>
        <Watch />
        <Lineup />
        <Example />
        <Setup />
        <section className="wall">
          <Teeth className="bg-[#f6f6fc]" />
          <StampingWall>
            <div className="mx-auto max-w-7xl px-4 py-24 md:px-8 md:py-36">
              <Perch
                note="left"
                says="In 1947, engineers taped a moth into a logbook. Great-aunt of mine."
                className="absolute top-14 left-[85%] lg:top-20 lg:left-[64%]"
              />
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
      <Guide />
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
      <Teeth className="bg-pink-copy" />
      <div className="mx-auto max-w-7xl px-4 py-24 md:px-8 md:py-32">
        <div className="relative max-w-[32rem] lg:w-fit lg:max-w-none">
          <h2 id="setup-title" className="poster max-w-[14ch] text-poster">
            Set it up before you need it
          </h2>
          <Perch
            says="Only need one today? Take the first ticket. An address is enough to open a case."
            className="absolute -top-6 left-[86%] lg:top-1/2 lg:left-full lg:ml-16"
          />
        </div>
        <ol className="paper-shadow mt-14 grid lg:grid-cols-3">
          {SETUP.map(({ admits, title, text }, index) => (
            <li
              key={title}
              className="ticket wall flex flex-col border-dashed border-line/60 p-6 not-last:border-b-2 md:p-9 lg:min-h-84 lg:not-last:border-r-2 lg:not-last:border-b-0"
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
