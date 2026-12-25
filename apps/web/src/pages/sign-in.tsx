import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import { useState } from "react";

import { describeError } from "../api/client";
import { useSignIn } from "../auth/use-sign-in";
import { Button } from "../ui/button";
import { GitHubMark } from "../ui/github-mark";
import { Logo } from "../ui/logo";
import { Sky } from "../ui/sky";
import { Typed } from "../ui/typed";
import { EXCHANGES, sentence } from "./landing/excuses";
import { useScene } from "./landing/use-scene";

const OPENING = EXCHANGES[0]!;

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
  const [turn, setTurn] = useState(0);
  const { mode, canvas, scene } = useScene([OPENING.reply], OPENING.excuse);
  const { excuse, reply, note } = EXCHANGES[turn]!;

  const notice = signIn.isError
    ? describeError(signIn.error)
    : failed
      ? "GitHub sign-in didn’t finish. Try again."
      : expired
        ? "Your session ended. Sign in to pick up where you left off."
        : null;

  const next = () => {
    const following = (turn + 1) % EXCHANGES.length;
    setTurn(following);
    scene.current?.play(EXCHANGES[following]!);
  };

  return (
    // The scene is lit for the dark, so the page is dark in either theme.
    <div
      data-theme="dark"
      className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-surface text-ink"
    >
      {mode === "still" ? <Sky /> : null}
      <title>Sign in – Commitopsy</title>
      {mode === "still" ? null : (
        <div className="absolute inset-x-0 top-0 h-[70%] md:h-full">
          <canvas
            ref={canvas}
            aria-hidden
            className={clsx(
              "size-full transition-opacity duration-500 ease-out",
              mode === "waiting" && "opacity-0"
            )}
          />
          <div className="absolute inset-x-0 bottom-0 h-[36%] bg-linear-to-t from-surface from-50% to-transparent" />
        </div>
      )}

      <header className="relative mx-auto flex h-20 w-full max-w-7xl items-center px-4 md:px-8">
        <Link to="/" className="rounded">
          <Logo />
        </Link>
      </header>
      <main className="relative mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pb-8 md:px-8 md:pb-12">
        <div
          aria-live="polite"
          className={mode === "still" ? "my-auto py-12" : "sr-only"}
        >
          <p className="text-xl text-ink-soft">
            <s className="decoration-trail decoration-4">“{sentence(excuse)}”</s>
          </p>
          <p className="mt-4 text-monument">{sentence(reply)}</p>
        </div>

        <div className="mt-auto grid items-end gap-x-12 gap-y-6 md:grid-cols-[1fr_auto]">
          <div>
            <h1 className="text-title font-bold tracking-tight">
              Sign in to see what changed
            </h1>
            <div role="status" className="max-w-xl text-lg">
              {notice ? <p className="mt-3">{notice}</p> : null}
            </div>
            {notice ? null : (
              // Has the last word, so it waits for the reply.
              <Typed
                key={note}
                text={note}
                delay={mode === "still" ? 0 : 3400}
                className="mt-3 min-h-14 max-w-xl text-lg text-ink-soft sm:min-h-7"
              />
            )}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row-reverse sm:justify-end">
            <Button
              variant="primary"
              className="md:min-h-12 md:px-6"
              pending={signIn.leaving}
              onClick={() => signIn.mutate()}
            >
              <GitHubMark />
              {signIn.leaving ? "Opening GitHub…" : "Sign in with GitHub"}
            </Button>
            <Button className="md:min-h-12" onClick={next}>
              Try another excuse
            </Button>
          </div>
        </div>
      </main>
    </div>
  );
}
