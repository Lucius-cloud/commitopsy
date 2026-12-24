import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { describeError } from "../../api/client";
import { useSignIn } from "../../auth/use-sign-in";
import { Button } from "../../ui/button";
import { Logo } from "../../ui/logo";
import { Example } from "./example";
import type { Scene, Words } from "./scene";

interface Chapter extends Words {
  title: string;
  caption: string;
}

const CHAPTERS: Chapter[] = [
  {
    title: "Every outage leaves a trail.",
    wide: ["Every outage", "leaves a trail."],
    tall: ["Every", "outage", "leaves", "a trail."],
    caption:
      "Commitopsy finds what changed before your deployment broke, and shows how far the evidence really goes."
  },
  {
    title: "A commit.",
    wide: ["A commit."],
    tall: ["A", "commit."],
    caption:
      "Someone pushes a change. Only the commit ties it to what ran next, so the line ahead is dashed."
  },
  {
    title: "A workflow.",
    wide: ["A workflow."],
    tall: ["A", "workflow."],
    caption:
      "GitHub named this run as the one that deployed, so the line ahead is solid."
  },
  {
    title: "A deployment.",
    wide: ["A deployment."],
    tall: ["A", "deployment."],
    caption: "It reached production. Everything up to here is on record."
  },
  {
    title: "Then it broke.",
    wide: ["Then it broke."],
    tall: ["Then", "it", "broke."],
    caption:
      "The trail stops before the failure. Coming first isn’t proof of being the cause, so Commitopsy never draws that line."
  }
];

/** Screens of scrolling per chapter. The CSS below uses the same number. */
const CHAPTER_SCREENS = 1.7;

type Mode = "waiting" | "scene" | "still";

const wantsStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
  typeof WebGL2RenderingContext === "undefined";

export function LandingPage() {
  return (
    // The scene is lit for the dark, so the page is dark in either theme.
    <div data-theme="dark" className="bg-surface text-ink">
      <title>Commitopsy – Every outage leaves a trail</title>
      <header className="absolute inset-x-0 top-0 z-10">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-4 md:px-8">
          <Logo />
          <SignIn label="Sign in" />
        </div>
      </header>
      <main>
        <Journey />
        <Example />
        <Certainty />
        <Setup />
        <section className="flex min-h-[80svh] flex-col items-center justify-center px-4 py-24 text-center">
          <h2 className="text-monument">Find what changed.</h2>
          <div className="mt-10">
            <SignIn label="Sign in with GitHub" primary />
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
      pending={signIn.leaving}
      onClick={() =>
        signIn.mutate(undefined, {
          onError: (error) => toast.error(describeError(error))
        })
      }
    >
      {signIn.leaving ? "Opening GitHub…" : label}
    </Button>
  );
}

function Journey() {
  const [mode, setMode] = useState<Mode>(() =>
    wantsStill() ? "still" : "waiting"
  );
  const [active, setActive] = useState(0);
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = mode === "still";

  useEffect(() => {
    const section = root.current;
    const surface = canvas.current;
    if (still || !section || !surface) return;

    let scene: Scene | undefined;
    let gone = false;
    const listeners = new AbortController();
    const { signal } = listeners;

    const follow = () => {
      const progress =
        -section.getBoundingClientRect().top /
        (surface.clientHeight * CHAPTER_SCREENS);

      scene?.setProgress(progress);
      setActive(
        Math.min(Math.max(Math.round(progress), 0), CHAPTERS.length - 1)
      );
    };
    const visibility = new IntersectionObserver(([entry]) =>
      scene?.setVisible(entry?.isIntersecting ?? true)
    );

    import("./scene")
      .then(({ createScene }) => {
        if (gone) return;
        scene = createScene(surface, CHAPTERS, () => setMode("scene"));
        follow();
        window.addEventListener("scroll", follow, { passive: true, signal });
        window.addEventListener("resize", follow, { signal });
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          window.addEventListener(
            "pointermove",
            ({ clientX, clientY }) =>
              scene?.setPointer(
                (clientX / window.innerWidth) * 2 - 1,
                (clientY / window.innerHeight) * 2 - 1
              ),
            { passive: true, signal }
          );
        }
        // A lost graphics context leaves an empty canvas behind.
        surface.addEventListener("webglcontextlost", () => setMode("still"), {
          signal
        });
        visibility.observe(surface);
      })
      .catch(() => {
        if (!gone) setMode("still");
      });

    return () => {
      gone = true;
      listeners.abort();
      visibility.disconnect();
      scene?.dispose();
    };
  }, [still]);

  return (
    <section ref={root} aria-label="How an incident unfolds" className="relative">
      {still ? null : (
        <div className="sticky top-0 h-svh">
          <canvas
            ref={canvas}
            aria-hidden
            className={clsx(
              "size-full transition-opacity duration-500 ease-out",
              mode === "waiting" && "opacity-0"
            )}
          />
          <div className="absolute inset-x-0 bottom-0 h-[30%] bg-linear-to-t from-surface from-55% to-transparent" />
        </div>
      )}
      <div className={clsx("relative", !still && "-mt-[100svh]")}>
        {CHAPTERS.map(({ title, caption }, index) => {
          const Heading = index === 0 ? "h1" : "h2";

          return (
            <div
              key={title}
              className={clsx(
                "flex flex-col items-center px-4 text-center",
                still ? "min-h-svh justify-center py-24" : "h-[170svh]"
              )}
            >
              <Heading
                className={clsx(
                  "text-monument",
                  !still && (mode === "scene" || index > 0) && "sr-only",
                  // Only seen when the scene is slow to arrive.
                  mode === "waiting" && index === 0 && "late-arrival mt-[26svh]"
                )}
              >
                {title}
              </Heading>
              <div
                className={clsx(
                  "max-w-xl",
                  still
                    ? "mt-10"
                    : "sticky bottom-[5svh] mt-auto transition-opacity duration-300 ease-out focus-within:opacity-100",
                  !still && active !== index && "pointer-events-none opacity-0"
                )}
              >
                <p className="text-lg text-pretty">{caption}</p>
                {index === 0 ? (
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
                    <SignIn label="Sign in with GitHub" primary />
                    <a
                      href="#certainty"
                      className="rounded py-2 underline underline-offset-4"
                    >
                      Skip to how it works
                    </a>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const CERTAINTIES = [
  {
    word: "Named.",
    text: "GitHub says exactly which run made the deployment.",
    dash: undefined
  },
  {
    word: "Matched.",
    text: "They share a commit. Nothing else ties them together.",
    dash: "28 22"
  },
  {
    word: "Missing.",
    text: "The link was never recorded, and Commitopsy says so.",
    dash: "0.1 24"
  }
];

function Certainty() {
  return (
    <section id="certainty" className="overflow-x-clip pt-32 pb-16 md:pt-48">
      <h2 className="mx-auto max-w-6xl px-4 text-center text-xl font-semibold md:px-8">
        The line tells you how sure it is
      </h2>
      <ul className="mt-16 md:mt-24">
        {CERTAINTIES.map(({ word, text, dash }) => (
          <li key={word} className="mb-20 text-center md:mb-32">
            <h3 className="text-monument px-4">{word}</h3>
            <svg aria-hidden className="line-travel mt-6 h-3 w-full">
              <line
                x1="0"
                x2="100%"
                y1="6"
                y2="6"
                className="stroke-trail"
                strokeWidth="8"
                strokeLinecap={dash === "0.1 24" ? "round" : "butt"}
                strokeDasharray={dash}
              />
            </svg>
            <p className="mx-auto mt-6 max-w-xl px-4 text-lg">{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STEPS = [
  {
    title: "Add an address to watch",
    text: "Commitopsy checks it on the schedule you choose, and opens an incident when it keeps failing."
  },
  {
    title: "Connect the repository behind it",
    text: "You choose on GitHub which repositories it can see."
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
      className="mx-auto max-w-6xl px-4 py-16 md:px-8 md:py-24"
    >
      <h2 id="setup-title" className="text-display font-bold tracking-tight">
        Set it up before you need it
      </h2>
      <ol className="mt-12 border-t border-line">
        {STEPS.map(({ title, text }, index) => (
          <li
            key={title}
            className="grid gap-x-8 gap-y-2 border-b border-line py-8 md:grid-cols-[4rem_1fr_1fr]"
          >
            <span aria-hidden className="text-xl font-bold text-trail">
              {index + 1}
            </span>
            <h3 className="text-xl font-semibold">{title}</h3>
            <p className="text-lg text-ink-soft">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
