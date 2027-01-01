import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { Perch } from "../../guide/guide";
import type { Recorder } from "../../paper/recorder";
import { isMoving, paintTape, Tape, type Phase } from "../../paper/tape";
import { Button } from "../../ui/button";
import { Teeth } from "../../ui/teeth";

const SAYS: Record<Phase, string> = {
  quiet: "All quiet. Suspiciously quiet.",
  deployed: "It’s live. So far, so good.",
  failing: "One failed check. Could be nothing.",
  open: "Two in a row. That’s an incident.",
  "rolled-back": "Rolled back. Nobody breathe.",
  recovering: "One good check. Don’t celebrate yet.",
  closed: "Two in a row. Incident closed."
};
const ACTION: Record<Phase, string> = {
  quiet: "Deploy on a Friday",
  deployed: "Deploying…",
  failing: "Checking again…",
  open: "Roll it back",
  "rolled-back": "Rolling back…",
  recovering: "Checking again…",
  closed: "Deploy on a Friday"
};
const GUIDE: Partial<Record<Phase, string>> = {
  quiet: "See that big yellow button? It’s Friday somewhere.",
  open: "You did that. I saw you. Now roll it back.",
  closed: "Fixed, and it’s on paper. Scroll on: who did it?"
};

/** The machine that listens to a service. Visitors get to break the service. */
export function Watch() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const flat = useRef<HTMLCanvasElement>(null);
  const recorder = useRef<Recorder | null>(null);
  const [phase, setPhase] = useState<Phase>("quiet");
  const [tape] = useState(() => new Tape(setPhase));
  const [state, setState] = useState<"waiting" | "ready" | "flat">(() =>
    window.WebGL2RenderingContext &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "waiting"
      : "flat"
  );
  const moving = isMoving(phase);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    let gone = false;
    let started = false;
    const give = () => {
      if (gone) return;
      recorder.current?.dispose();
      recorder.current = null;
      setState("flat");
    };
    const visibility = new IntersectionObserver(
      ([entry]) => {
        const visible = entry?.isIntersecting ?? false;
        recorder.current?.setVisible(visible);
        if (!visible || started) return;
        started = true;
        import("../../paper/recorder")
          .then(({ createRecorder }) =>
            createRecorder(surface, tape, () => setState("ready"))
          )
          .then((made) => {
            if (gone) return made.dispose();
            recorder.current = made;
            made.setVisible(true);
            made.run();
          })
          .catch(give);
      },
      { rootMargin: "25% 0px" }
    );
    visibility.observe(surface);
    surface.addEventListener("webglcontextlost", give);

    return () => {
      gone = true;
      visibility.disconnect();
      surface.removeEventListener("webglcontextlost", give);
      recorder.current?.dispose();
      recorder.current = null;
    };
  }, [tape]);

  // Without the machine, the paper lies flat and shows how it ended.
  useEffect(() => {
    if (state !== "flat") return;
    if (isMoving(tape.phase)) tape.step(4);

    const paper = flat.current;
    const context = paper?.getContext?.("2d");
    if (!paper || !context) return;
    const paint = () => {
      const density = Math.min(window.devicePixelRatio, 2);
      const { clientWidth: width, clientHeight: height } = paper;
      paper.width = width * density;
      paper.height = height * density;
      paintTape(context, tape, {
        width,
        height,
        needle: width,
        speed: Math.max(60, width / 9),
        density
      });
    };
    void document.fonts.load('15px "Departure Mono"').then(paint, paint);
    const size = new ResizeObserver(paint);
    size.observe(paper);
    return () => size.disconnect();
  }, [state, tape, phase]);

  const act = () => {
    if (moving) return;
    recorder.current?.press();
    if (tape.phase === "open") tape.rollBack();
    else tape.deploy();
    recorder.current?.run();
  };

  return (
    <section
      id="watch"
      aria-labelledby="watch-title"
      className="green-copy relative scroll-mt-16 overflow-clip"
    >
      <Teeth className="bg-wall" />
      <div className="relative z-10 mx-auto max-w-7xl px-4 pt-20 md:px-8 md:pt-28">
        <div className="relative lg:w-fit">
          <h2 id="watch-title" className="poster text-poster">
            The needle knows first
          </h2>
          <Perch
            says={GUIDE[phase] ?? ""}
            className="absolute top-1/2 left-[86%] lg:left-full lg:ml-20"
          />
        </div>
        <p className="mt-5 max-w-xl text-lg text-pretty text-ink-soft">
          Commitopsy opens your address on a schedule and writes down every
          answer. This service is made up, so go ahead and break it.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
          <Button
            variant="primary"
            className="min-w-52 md:min-h-12"
            pending={moving}
            onClick={act}
          >
            {ACTION[phase]}
          </Button>
          <p
            role="status"
            className={clsx(
              "min-h-18 font-hand text-[2.25rem] leading-none sm:min-h-9",
              (phase === "failing" || phase === "open") && "text-fail"
            )}
          >
            {SAYS[phase]}
          </p>
        </div>
      </div>
      {state === "flat" ? (
        <canvas
          ref={flat}
          data-flat
          aria-hidden
          className="paper-shadow mt-12 mb-20 block h-44 w-full md:h-56"
        />
      ) : (
        <canvas
          ref={canvas}
          aria-hidden
          // The button does the same for everyone else.
          onClick={act}
          className={clsx(
            "-mt-8 block h-88 w-full cursor-pointer transition-opacity duration-300 ease-out md:-mt-14 md:h-[33rem]",
            state === "ready" ? "opacity-100" : "opacity-0"
          )}
        />
      )}
    </section>
  );
}
