import { useEffect, useRef, useState } from "react";

import type { ReceiptLine } from "../paper/lines";
import type { TownScene } from "./scene";

/**
 * Builds the town in a canvas. The page says the same in words and shows a
 * still of it until then, so the canvas is hidden from screen readers and can
 * fail safely.
 */
export function useTown(lines: ReceiptLine[]) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<TownScene | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!window.WebGL2RenderingContext);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !window.WebGL2RenderingContext) return;

    const listeners = new AbortController();
    const { signal } = listeners;
    let created: TownScene | undefined;
    let visible = false;

    const start = async () => {
      // The headline comes first.
      await document.fonts.ready;
      await new Promise((painted) =>
        requestAnimationFrame(() => setTimeout(painted))
      );
      const { createTown } = await import("./scene");
      if (signal.aborted) return;
      const made = await createTown(surface, lines, {
        still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        onReady: () => setReady(true)
      });
      // The page may have gone while the town was being built.
      if (signal.aborted) {
        made.dispose();
        return;
      }
      created = made;
      created.setVisible(visible);
      setScene(created);
      // A lost graphics context leaves an empty canvas behind.
      surface.addEventListener("webglcontextlost", () => setFailed(true), {
        signal
      });
      if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        window.addEventListener(
          "pointermove",
          ({ clientX, clientY }) =>
            created?.setPointer({
              x: (clientX / window.innerWidth) * 2 - 1,
              y: 1 - (clientY / window.innerHeight) * 2
            }),
          { passive: true, signal }
        );
        document.documentElement.addEventListener(
          "pointerleave",
          () => created?.setPointer(null),
          { signal }
        );
      }
    };

    // Where there is no room for it, it is never downloaded.
    let started = false;
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      created?.setVisible(visible);
      if (visible && !started) {
        started = true;
        start().catch(() => setFailed(true));
      }
    });
    visibility.observe(surface);

    return () => {
      listeners.abort();
      visibility.disconnect();
      created?.dispose();
      setScene(null);
      setReady(false);
    };
  }, [lines]);

  return { canvas, scene, ready, failed };
}
