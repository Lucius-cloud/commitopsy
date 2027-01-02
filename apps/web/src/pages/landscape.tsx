import clsx from "clsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { PinLabel } from "../field/pin-label";
import type { FieldShape } from "../field/scene";
import { useField } from "../field/use-field";
import { landscapeSettings } from "../field/view";
import { Player, type PlayerMark } from "../ui/player";
import { clock } from "../ui/time";
import { ROWS, type Span } from "./landscape-model";

export interface Sign {
  key: string;
  text: string;
  tone: "fail" | "trail" | "plain";
  column: number;
  row: number;
  height: number;
}

export interface Picture {
  shape: FieldShape;
  signs: Sign[];
  /** The column in the middle of a narrow screen. */
  middle: number;
}

/**
 * The top of a page: its text, over what was recorded. With a player, any
 * moment can be gone back to. The page says the same in words further down.
 */
export function Landscape({
  children,
  span,
  draw,
  arrival,
  player
}: {
  children: ReactNode;
  /** Left out while loading. The space is held. */
  span: Span | undefined;
  /** What to show at a moment. Has to keep its identity between renders. */
  draw: (moment: number) => Picture;
  /** What came in last, and where. Something new sends one ring out. */
  arrival?: { id: number; column: number; row: number } | undefined;
  player?: { label: string; marks: PlayerMark[]; live?: boolean } | undefined;
}) {
  const text = useRef<HTMLDivElement>(null);
  const signs = useRef<Array<HTMLSpanElement | null>>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const { canvas, scene, ready } = useField(() =>
    landscapeSettings({
      rows: ROWS,
      middle: 48,
      above: () => text.current?.offsetHeight ?? 0
    })
  );

  const end = span?.end ?? 0;
  const moment =
    chosen === null || !span
      ? end
      : Math.min(Math.max(chosen, span.start), end);
  const picture = useMemo(
    () => (span ? draw(moment) : null),
    [draw, moment, span]
  );

  useEffect(() => {
    if (!picture) return;
    scene?.setShape(picture.shape);
    scene?.setFocus(picture.middle);
    scene?.setPins(
      picture.signs.flatMap((sign, index) => {
        const element = signs.current[index];
        return element ? [{ ...sign, element }] : [];
      })
    );
  }, [scene, picture]);

  const heard = useRef<number>(undefined);
  useEffect(() => {
    if (!scene || !arrival) return;
    if (heard.current !== undefined && heard.current !== arrival.id) {
      scene.ring(arrival);
    }
    heard.current = arrival.id;
    // The same arrival is a new object on every render.
  }, [scene, arrival?.id]);

  return (
    <div
      data-guide="landscape"
      className="relative ml-[calc(50%-50cqw)] w-[100cqw] overflow-clip"
    >
      <canvas
        ref={canvas}
        aria-hidden
        className={clsx(
          "absolute inset-0 size-full transition-opacity duration-500 ease-out",
          "mask-b-from-82% mask-b-to-98%",
          ready && picture ? "opacity-100" : "opacity-0"
        )}
      />
      {picture?.signs.map(({ key, text: said, tone }, index) => (
        <span
          key={key}
          ref={(element) => {
            signs.current[index] = element;
          }}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0"
        >
          <PinLabel shown={ready} tone={tone}>
            {said}
          </PinLabel>
        </span>
      ))}
      <div className="relative mx-auto max-w-7xl px-4 md:px-8">
        <div ref={text} className="pt-8 pb-6 md:pt-12">
          {children}
        </div>
        <div className="h-88 md:h-[clamp(20rem,46svh,28rem)]" />
        {player && span ? (
          <Player
            label={player.label}
            valueText={clock(moment)}
            bubble={
              chosen === null
                ? "Drag to rewind"
                : moment === end && player.live
                  ? "Now"
                  : clock(moment)
            }
            axis={[span.start, span.end]}
            range={[span.start, span.end]}
            step={60_000}
            value={moment}
            marks={player.marks}
            onSeek={setChosen}
          />
        ) : null}
      </div>
    </div>
  );
}
