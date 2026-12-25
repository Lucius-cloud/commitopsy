import { useEffect, useRef, useState } from "react";

import type { Words } from "./excuses";
import type { Scene } from "./scene";

/** `still` is for people and browsers that go without the moving scene. */
export type SceneMode = "waiting" | "scene" | "still";

const wantsStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
  typeof WebGL2RenderingContext === "undefined";

/** Draws the words in 3D on the returned canvas, once the code has loaded. */
export function useScene(
  words: Words[],
  excuse: Words,
  /** Where to begin, for example after a reload further down the page. */
  progressOf: (surface: HTMLCanvasElement) => number = () => 0
) {
  const [mode, setMode] = useState<SceneMode>(() =>
    wantsStill() ? "still" : "waiting"
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<Scene>(undefined);
  const start = useRef({ words, excuse, progressOf });
  const still = mode === "still";

  useEffect(() => {
    const surface = canvas.current;
    if (still || !surface) return;

    let gone = false;
    const listeners = new AbortController();
    const { signal } = listeners;
    const visibility = new IntersectionObserver(([entry]) =>
      scene.current?.setVisible(entry?.isIntersecting ?? true)
    );

    import("./scene")
      .then(({ createScene }) => {
        if (gone) return;
        const begin = start.current;
        scene.current = createScene(surface, begin.words, begin.excuse, () =>
          setMode("scene")
        );
        scene.current.setProgress(begin.progressOf(surface));
        if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          window.addEventListener(
            "pointermove",
            ({ clientX, clientY }) =>
              scene.current?.setPointer(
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
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [still]);

  return { mode, canvas, scene };
}
