import { Stamp as StampIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode
} from "react";

import { printStamp } from "../../paper/print";
import type { Stamper } from "../../paper/stamper";
import { Button } from "../../ui/button";

const WORDS = [
  "Not established",
  "Works on my machine",
  "Not my commit",
  "LGTM",
  "Shipped on a Friday",
  "Known issue"
];
/** Where the button stamps: beside the words, or on a phone below them. */
const BESIDE = [
  [0.71, 0.46],
  [0.85, 0.3],
  [0.72, 0.7],
  [0.85, 0.57],
  [0.71, 0.24],
  [0.85, 0.12]
] as const;
/** Down from the top of the empty space, in pixels. */
const BELOW = [
  [0.36, 45],
  [0.64, 112],
  [0.38, 178],
  [0.64, 50],
  [0.36, 116],
  [0.62, 172]
] as const;
const MOST_MARKS = 14;
/** The picture reaches this far above the wall, so a held stamp isn’t cut off. */
const ABOVE = 192;

interface Mark {
  id: number;
  word: string;
  /** Percentages, so marks stay in place when the window changes. */
  x: number;
  y: number;
  turn: number;
}

/** A wall with a rubber stamp. Clicking the wall stamps it. */
export function StampingWall({ children }: { children: ReactNode }) {
  const wall = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stamper = useRef<Stamper | null>(null);
  const count = useRef(0);
  const [ready, setReady] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);

  useEffect(() => {
    const surface = canvas.current;
    // Without the stamp itself, a click still leaves its ink.
    if (
      !surface ||
      !window.WebGL2RenderingContext ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let gone = false;
    let started = false;
    const visibility = new IntersectionObserver(([entry]) => {
      const visible = entry?.isIntersecting ?? false;
      stamper.current?.setVisible(visible);
      if (!visible || started) return;
      started = true;
      import("../../paper/stamper")
        .then(({ createStamper }) => {
          if (gone) return;
          stamper.current = createStamper(
            surface,
            ({ width, height }) =>
              width >= 1024
                ? {
                    x: width * 0.7,
                    y: ABOVE + (height - ABOVE) * 0.62,
                    scale: 1
                  }
                : { x: width * 0.42, y: height - 100, scale: 0.72 },
            () => setReady(true)
          );
          stamper.current.setVisible(true);
        })
        .catch(() => undefined);
    });
    visibility.observe(surface);
    const lost = () => {
      setReady(false);
      stamper.current?.dispose();
      stamper.current = null;
    };
    surface.addEventListener("webglcontextlost", lost);

    return () => {
      gone = true;
      visibility.disconnect();
      surface.removeEventListener("webglcontextlost", lost);
      stamper.current?.dispose();
      stamper.current = null;
    };
  }, []);

  const press = (x: number, y: number) => {
    const { width, height } = wall.current!.getBoundingClientRect();
    const id = count.current++;
    const leave = () =>
      setMarks((before) => [
        ...before.slice(1 - MOST_MARKS),
        {
          id,
          word: WORDS[id % WORDS.length]!,
          x: (x / width) * 100,
          y: (y / height) * 100,
          turn: -4
        }
      ]);
    if (stamper.current) stamper.current.press({ x, y: y + ABOVE }, leave);
    else leave();
  };

  /** Only the wall itself, not what hangs on it. */
  const placeOf = ({ target, clientX, clientY }: MouseEvent) => {
    if ((target as Element).closest("a, button")) return null;
    const { left, top } = wall.current!.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };

  const last = marks.at(-1);

  return (
    <div
      ref={wall}
      className="relative isolate overflow-x-clip pb-72 lg:pb-0"
      // The button does the same for everyone without a mouse.
      onClick={(event) => {
        const at = placeOf(event);
        // Letting go after selecting text is a click too.
        if (at && !window.getSelection()?.toString()) press(at.x, at.y);
      }}
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse") return;
        const at = placeOf(event);
        // It keeps clear of the text until it is asked to stamp there.
        const clear = at && at.x > wall.current!.clientWidth * 0.52;
        stamper.current?.follow(clear ? { x: at.x, y: at.y + ABOVE } : null);
      }}
      onPointerLeave={() => stamper.current?.follow(null)}
    >
      {children}
      <div className="absolute bottom-8 left-4 md:left-8 lg:right-12 lg:left-auto">
        <Button
          onClick={() => {
            const { clientWidth: width, clientHeight: height } = wall.current!;
            const wide = width >= 1024;
            const spots = wide ? BESIDE : BELOW;
            const [x, y] = spots[count.current % spots.length]!;
            press(width * x, wide ? height * y : height - 288 + y);
          }}
        >
          <StampIcon aria-hidden size={16} />
          Stamp it
        </Button>
        <p role="status" className="sr-only">
          {last ? `Stamped “${last.word}”` : null}
        </p>
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 mix-blend-multiply"
      >
        {marks.map((mark) => (
          <Ink key={mark.id} {...mark} />
        ))}
      </div>
      {window.WebGL2RenderingContext ? (
        <canvas
          ref={canvas}
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 -top-48 bottom-0 h-[calc(100%+12rem)] w-full transition-opacity duration-300 ease-out ${ready ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </div>
  );
}

/** What the stamp leaves behind. */
function Ink({ word, x, y, turn }: Mark) {
  const place = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let gone = false;
    printStamp(word, "#e9a63a")
      .then((print) => {
        if (gone || !place.current) return;
        print.className = "size-full";
        place.current.replaceChildren(print);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [word]);

  return (
    <span
      ref={place}
      className="absolute aspect-[3/1] w-[12.25rem] -translate-x-1/2 -translate-y-1/2 opacity-90 lg:w-[17rem]"
      style={{ left: `${x}%`, top: `${y}%`, rotate: `${turn}deg` }}
    />
  );
}
