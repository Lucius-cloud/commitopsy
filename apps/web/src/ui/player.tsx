import clsx from "clsx";

export interface PlayerMark {
  at: number;
  failed: boolean;
}

/** Health checks on a time line that can be dragged to any moment. */
export function Player({
  className,
  label,
  valueText,
  bubble,
  axis: [start, end],
  range: [min, max],
  step,
  precision = "any",
  value,
  marks,
  onSeek
}: {
  className?: string;
  label: string;
  /** The moment in words, for screen readers. */
  valueText: string;
  /** Shown above the playhead. */
  bubble: string;
  axis: readonly [number, number];
  /** The part of the axis that can be chosen. */
  range: readonly [number, number];
  /** How far an arrow key moves. */
  step: number;
  /** The smallest difference that dragging makes. */
  precision?: number | "any";
  value: number;
  marks: PlayerMark[];
  onSeek: (value: number) => void;
}) {
  const share = (at: number) => ((at - start) / (end - start)) * 100;
  const place = share(value);

  return (
    <div
      data-guide="player"
      className={clsx(
        "pointer-events-auto absolute inset-x-4 bottom-4 md:inset-x-8 md:bottom-6",
        className
      )}
    >
      <div className="relative h-14 rounded-xl border border-line bg-raised">
        <div className="absolute inset-x-5 inset-y-0">
          <svg
            aria-hidden
            className="absolute inset-0 size-full overflow-visible"
          >
            {marks.map(({ at, failed }) => (
              <svg key={at} x={`${share(at)}%`} y="50%" overflow="visible">
                <path
                  d={failed ? "M-3.5-3.5 3.5 3.5M3.5-3.5-3.5 3.5" : "M0-6V6"}
                  className={clsx(
                    "transition-opacity duration-150",
                    failed ? "stroke-fail" : "stroke-ink-soft",
                    at > value + (end - start) / 1000 && "opacity-35"
                  )}
                  strokeWidth={failed ? 2 : 1.5}
                />
              </svg>
            ))}
          </svg>
          <input
            type="range"
            aria-label={label}
            aria-valuetext={valueText}
            min={min}
            max={max}
            step={precision}
            value={value}
            onChange={({ target }) => onSeek(Number(target.value))}
            onKeyDown={(event) => {
              const by = {
                ArrowLeft: -step,
                ArrowDown: -step,
                ArrowRight: step,
                ArrowUp: step
              }[event.key];
              if (by === undefined) return;
              event.preventDefault();
              onSeek(Math.min(Math.max(value + by, min), max));
            }}
            // Half a thumb wider on both sides, so its middle is the value.
            className="player absolute inset-y-0"
            style={{
              left: `calc(${share(min)}% - 1.375rem)`,
              width: `calc(${share(max) - share(min)}% + 2.75rem)`
            }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-y-px left-0 w-full"
            style={{ transform: `translateX(${place}%)` }}
          >
            <span className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-ink" />
            <span
              className="absolute bottom-full left-0 mb-2 rounded-md bg-ink px-2 py-1 text-sm font-medium whitespace-nowrap text-surface"
              // Leans inwards near the ends, so it stays on a phone's screen.
              style={{
                transform: `translateX(${place > 85 ? -75 : place < 15 ? -25 : -50}%)`
              }}
            >
              {bubble}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
