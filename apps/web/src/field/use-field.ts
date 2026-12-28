import { useEffect, useRef, useState } from "react";

import type { FieldOptions, FieldScene } from "./scene";

/**
 * Draws a field on a canvas. It repeats what the page says in words, so the
 * canvas is hidden from screen readers and can fail safely.
 */
export function useField(load: () => Promise<FieldOptions>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<FieldScene | null>(null);
  const [ready, setReady] = useState(false);
  const [options] = useState(() => load);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !window.WebGL2RenderingContext) return;

    const listeners = new AbortController();
    const { signal } = listeners;
    let created: FieldScene | undefined;

    const start = () =>
      Promise.all([import("./scene"), options()])
        .then(([{ createField }, settings]) => {
          if (signal.aborted) return;

          created = createField(surface, settings, {
            still: window.matchMedia("(prefers-reduced-motion: reduce)")
              .matches,
            onReady: () => setReady(true)
          });
          setScene(created);
          // A lost graphics context leaves an empty canvas behind.
          surface.addEventListener("webglcontextlost", () => setReady(false), {
            signal
          });
          window.addEventListener(
            "click",
            ({ clientX, clientY, target }) => {
              // Only the ground itself, not what is written over it.
              if (
                target instanceof Element &&
                target.closest("a, button, input, label, header")
              ) {
                return;
              }
              const { left, top, width, height } =
                surface.getBoundingClientRect();
              const x = ((clientX - left) / width) * 2 - 1;
              const y = 1 - ((clientY - top) / height) * 2;
              if (Math.abs(x) <= 1 && Math.abs(y) <= 1) created?.strike({ x, y });
            },
            { signal }
          );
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
        })
        .catch(() => {});

    // Small screens hide some of these, and then never download the scene.
    let started = false;
    const visibility = new IntersectionObserver(([entry]) => {
      const visible = entry?.isIntersecting ?? false;
      created?.setVisible(visible);
      if (visible && !started) {
        started = true;
        void start();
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
  }, [options]);

  return { canvas, scene, ready };
}
