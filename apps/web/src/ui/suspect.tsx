import clsx from "clsx";
import { useEffect, useRef } from "react";

export type SuspectKind =
  "commit" | "run" | "deployment" | "health" | "unknown";

const BODIES: Record<SuspectKind, string> = {
  commit: "rounded-full",
  run: "rounded-t-full",
  deployment: "rounded-t-md",
  health: "rounded-full",
  unknown: "rounded-t-full border-2 border-b-0 border-dashed border-line-strong"
};

/**
 * A piece of evidence with a face. Like everywhere else, blue is linked to the
 * failure's deployment, grey is not, and a dashed one was never recorded.
 */
export function Suspect({
  kind,
  linked,
  talking = 0,
  className,
  height
}: {
  kind: SuspectKind;
  linked: boolean;
  /** Milliseconds to move its mouth for. */
  talking?: number;
  className?: string;
  /** A share of what it stands in. */
  height?: string;
}) {
  const eyes = useWatchfulEyes();

  return (
    <span
      aria-hidden
      className={clsx(
        "@container relative block",
        BODIES[kind],
        kind !== "unknown" && (linked ? "bg-suspect" : "bg-bystander"),
        className
      )}
      style={{ height }}
    >
      {kind === "deployment" ? (
        // Parcel tape.
        <span className="absolute inset-y-0 left-1/2 w-[14cqw] -translate-x-1/2 bg-eye/15" />
      ) : null}
      <span
        ref={eyes}
        className="absolute top-[min(24cqw,1.75rem)] left-1/2 flex -translate-x-1/2 gap-[7cqw]"
      >
        {[0, 1].map((eye) => (
          <span
            key={eye}
            className="eye grid size-[clamp(0.75rem,25cqw,2.25rem)] place-items-center overflow-hidden rounded-full bg-eye"
          >
            <span className="size-1/2 translate-x-(--look-x,0) translate-y-(--look-y,0) rounded-full bg-pupil transition-transform duration-100 ease-out" />
          </span>
        ))}
      </span>
      <span
        // A new sentence starts the mouth again.
        key={talking}
        className={clsx(
          "absolute top-[calc(min(24cqw,1.75rem)+clamp(0.75rem,25cqw,2.25rem)+8cqw)] left-1/2 h-[max(0.1875rem,5cqw)] w-[24cqw] -translate-x-1/2 rounded-full",
          kind === "unknown" ? "bg-line-strong" : "bg-eye",
          talking > 0 && "mouth"
        )}
        style={
          talking > 0
            ? { animationIterationCount: Math.ceil(talking / 180) }
            : undefined
        }
      />
    </span>
  );
}

/** Makes a pair of eyes look at the pointer. */
function useWatchfulEyes() {
  const eyes = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (
      !window.matchMedia?.(
        "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)"
      ).matches
    ) {
      return;
    }

    let frame = 0;
    const look = ({ clientX, clientY }: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!eyes.current) return;
        const { left, top, width, height } =
          eyes.current.getBoundingClientRect();
        const x = clientX - left - width / 2;
        const y = clientY - top - height / 2;
        const reach = Math.min(Math.hypot(x, y) / 90, 1) * 48;
        const angle = Math.atan2(y, x);
        const { style } = eyes.current;
        style.setProperty("--look-x", `${Math.cos(angle) * reach}%`);
        style.setProperty("--look-y", `${Math.sin(angle) * reach}%`);
      });
    };

    window.addEventListener("pointermove", look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", look);
    };
  }, []);

  return eyes;
}
