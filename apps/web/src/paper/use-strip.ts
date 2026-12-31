import { useEffect, useRef, useState } from "react";

import type { StripOptions, StripScene } from "./strip";

/**
 * Hangs a receipt in a canvas. The page says the same in words, so the canvas
 * is hidden from screen readers and can fail safely.
 */
export function useStrip(options: StripOptions) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<StripScene | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!window.WebGL2RenderingContext);
  const [settings] = useState(options);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !window.WebGL2RenderingContext) return;

    const listeners = new AbortController();
    const { signal } = listeners;
    let created: StripScene | undefined;
    let visible = false;

    const start = async () => {
      const { createStrip } = await import("./strip");
      if (signal.aborted) return;
      const made = await createStrip(surface, settings, {
        still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        onReady: () => setReady(true)
      });
      // The page may have gone while the paper was being printed.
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
          ({ clientX, clientY }) => {
            const { left, top, width, height } =
              surface.getBoundingClientRect();
            const x = ((clientX - left) / width) * 2 - 1;
            const y = 1 - ((clientY - top) / height) * 2;
            const over = Math.abs(x) <= 1 && Math.abs(y) <= 1;
            created?.setPointer(over ? { x, y } : null);
          },
          { passive: true, signal }
        );
        document.documentElement.addEventListener(
          "pointerleave",
          () => created?.setPointer(null),
          { signal }
        );
      }
    };

    // Small screens hide some of these, and then never download the scene.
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
  }, [settings]);

  return { canvas, scene, ready, failed };
}
