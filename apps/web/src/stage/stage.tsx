import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { StageModel } from "./model";
import type { StageScene } from "./scene";

/**
 * The top of a page: its title, over its own records drawn in light.
 *
 * Always dark, like the landing page. The drawing repeats what the page says
 * below in words, so it's hidden from screen readers and can fail safely.
 */
export function Stage({
  model,
  tall = false,
  start,
  end,
  failureLabel,
  children
}: {
  /** Undefined while loading. */
  model: StageModel | undefined;
  tall?: boolean;
  /** What the left and right edges mean. */
  start?: ReactNode;
  end?: ReactNode;
  failureLabel?: string;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<StageScene | null>(null);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState<number | null>(null);

  useEffect(() => {
    if (!window.WebGL2RenderingContext) return;

    const listeners = new AbortController();
    const { signal } = listeners;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let created: StageScene | undefined;

    import("./scene")
      .then(({ createStage }) => {
        if (signal.aborted || !canvas.current || !band.current) return;

        created = createStage(canvas.current, band.current, {
          still,
          onReady: () => setReady(true),
          onFailurePlaced: setFailure
        });
        setScene(created);
        canvas.current.addEventListener(
          "webglcontextlost",
          () => setReady(false),
          { signal }
        );
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          canvas.current.parentElement?.addEventListener(
            "pointermove",
            ({ clientX, clientY }) =>
              created?.setPointer(
                (clientX / window.innerWidth) * 2 - 1,
                (clientY / window.innerHeight) * 2 - 1
              ),
            { passive: true, signal }
          );
        }
      })
      // Without the drawing, the page still has its title and its lists.
      .catch(() => {});

    return () => {
      listeners.abort();
      created?.dispose();
      setScene(null);
      setReady(false);
    };
  }, []);

  // Queries return new objects on every refresh, so compare what is drawn.
  const drawn = model && JSON.stringify(model);
  useEffect(() => {
    if (scene && drawn) scene.setModel(JSON.parse(drawn) as StageModel);
  }, [scene, drawn]);

  return (
    <div
      data-theme="dark"
      className="stage-sky relative left-1/2 w-[100cqw] -translate-x-1/2 text-ink in-[[data-theme=light]]:bg-surface"
    >
      <canvas
        ref={canvas}
        aria-hidden
        className={clsx(
          "absolute inset-0 size-full mask-[linear-gradient(black_calc(100%-6rem),transparent_calc(100%-3rem))] transition-opacity duration-500",
          ready ? "opacity-100" : "opacity-0"
        )}
      />
      <div className="pointer-events-none relative mx-auto max-w-6xl px-4 md:px-8 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
        <div className={tall ? "pt-10 md:pt-16" : "pt-8 md:pt-12"}>
          {children}
        </div>
        <div
          ref={band}
          aria-hidden
          className={clsx("relative", tall ? "h-60 md:h-88" : "h-52 md:h-72")}
        >
          {failureLabel && ready && failure !== null ? (
            <p
              className="absolute top-3 -translate-x-full pr-3 text-sm font-semibold whitespace-nowrap text-fail md:top-6"
              style={{ left: failure }}
            >
              {failureLabel}
            </p>
          ) : null}
        </div>
        {start || end ? (
          <div className="flex items-end justify-between gap-6 pb-4 text-sm text-ink-soft">
            <p>{start}</p>
            <p className="shrink-0 text-right">{end}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
