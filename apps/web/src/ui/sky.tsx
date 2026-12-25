import { useEffect, useRef } from "react";

import { seeded } from "../stage/random";

/*
 * The night behind a page. Stars have depth, so the near ones move more as the
 * page scrolls. Only drawn when something moves, and never by itself.
 */

const random = seeded(23);
const STARS = Array.from({ length: 420 }, () => ({
  x: random(),
  y: random(),
  /** 1 is near, 0 far away. */
  near: random() ** 2,
  bright: random() ** 4,
  tinted: random() > 0.75
}));

/** The product's own drawing, as a constellation: a trail that stops short. */
const TRAIL = [
  [0, 0],
  [0.4, 0.34],
  [0.52, 0.85]
] as const;
const FAILURE = [1.02, 1.12] as const;

function draw(
  canvas: HTMLCanvasElement,
  scroll: number,
  pointer: { x: number; y: number }
) {
  const context = canvas.getContext("2d");
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!context || !width) return;

  const ratio = Math.min(window.devicePixelRatio, 2);
  if (canvas.width !== Math.round(width * ratio)) canvas.width = width * ratio;
  if (canvas.height !== Math.round(height * ratio))
    canvas.height = height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const style = getComputedStyle(canvas);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const [ink, trail, fail] = [token("ink"), token("trail"), token("fail")];
  const night = style.colorScheme.includes("dark");

  const dot = (x: number, y: number, radius: number) => {
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  };

  // Stars
  const count = Math.min(STARS.length, (width * height) / 3400);
  for (const { x, y, near, bright, tinted } of STARS.slice(0, count)) {
    const span = height + 40;
    const down = y * span - scroll * (0.03 + near * 0.16);
    // Next to small text, a star looks like a full stop.
    const beside = Math.abs(x - 0.5) * width < 590;
    context.globalAlpha =
      ((night ? 0.16 : 0.1) + bright * (night ? 0.7 : 0.3)) *
      (beside ? 0.3 : 1);
    context.fillStyle = tinted ? trail : ink;
    dot(
      x * width - pointer.x * (2 + near * 16),
      (((down % span) + span) % span) - 20 - pointer.y * (2 + near * 10),
      0.5 + near * 0.5 + bright * 0.7
    );
  }

  // The constellation needs a margin to be seen in.
  if (width < 1280) return;
  const size = Math.min((width - 1152) * 0.34, 150);
  const place = ([x, y]: readonly [number, number]) =>
    [
      26 + x * size - pointer.x * 9,
      height * 0.56 + y * size - pointer.y * 6 - Math.min(scroll * 0.06, 90)
    ] as const;
  const points = TRAIL.map(place);

  context.globalAlpha = night ? 0.4 : 0.35;
  context.strokeStyle = trail;
  context.lineWidth = 1;
  points.slice(1).forEach(([x, y], index) => {
    // Dashed where only a commit matches, as everywhere else.
    context.setLineDash(index === 0 ? [4, 4] : []);
    context.beginPath();
    context.moveTo(...points[index]!);
    context.lineTo(x, y);
    context.stroke();
  });
  context.setLineDash([]);
  context.globalAlpha = night ? 0.85 : 0.6;
  context.fillStyle = trail;
  points.forEach(([x, y]) => dot(x, y, 2));
  context.fillStyle = fail;
  dot(...place(FAILURE), 2.4);
}

export function Sky() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pointer = { x: 0, y: 0 };
    const listeners = new AbortController();
    const { signal } = listeners;
    let waiting = 0;
    const refresh = () => {
      waiting ||= requestAnimationFrame(() => {
        waiting = 0;
        draw(surface, still ? 0 : window.scrollY, pointer);
      });
    };

    refresh();
    const size = new ResizeObserver(refresh);
    size.observe(surface);
    const theme = new MutationObserver(refresh);
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });

    if (!still) {
      window.addEventListener("scroll", refresh, { passive: true, signal });
      if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        window.addEventListener(
          "pointermove",
          ({ clientX, clientY }) => {
            pointer.x = (clientX / window.innerWidth) * 2 - 1;
            pointer.y = (clientY / window.innerHeight) * 2 - 1;
            refresh();
          },
          { passive: true, signal }
        );
      }
    }
    return () => {
      cancelAnimationFrame(waiting);
      listeners.abort();
      size.disconnect();
      theme.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvas}
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 size-full"
    />
  );
}
