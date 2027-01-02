import { useReducedMotion, useSpring } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useRef } from "react";

const SPRING = { stiffness: 300, damping: 32 };

/**
 * The only light in the room. It follows a mouse across the wall, and otherwise
 * stays on whoever is being questioned. Has to be a child of the wall.
 */
export function Flashlight({
  on
}: {
  /** The index of a suspect. */
  on: number;
}) {
  const beam = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const x = useSpring(0, SPRING);
  const y = useSpring(0, SPRING);

  useEffect(() => {
    const wall = beam.current?.parentElement;
    if (!wall) return;

    const rest = (at: "jump" | "set") => {
      const box = wall.getBoundingClientRect();
      const suspect = wall
        .querySelectorAll("button")
        [on]?.getBoundingClientRect();
      if (!suspect) return;
      x[at](suspect.left + suspect.width / 2 - box.left);
      y[at](box.height * 0.5);
    };
    const follow = ({ pointerType, clientX, clientY }: PointerEvent) => {
      if (still || pointerType !== "mouse") return;
      const box = wall.getBoundingClientRect();
      x.set(clientX - box.left);
      y.set(clientY - box.top);
    };
    const leave = () => rest(still ? "jump" : "set");

    let placed = false;
    const size = new ResizeObserver(() => {
      if (placed) rest("jump");
      else leave();
      placed = true;
    });
    size.observe(wall);
    wall.addEventListener("pointermove", follow, { passive: true });
    wall.addEventListener("pointerleave", leave);
    return () => {
      size.disconnect();
      wall.removeEventListener("pointermove", follow);
      wall.removeEventListener("pointerleave", leave);
    };
  }, [on, still, x, y]);

  return (
    <div
      ref={beam}
      aria-hidden
      className="pointer-events-none absolute inset-0"
    >
      <m.div
        className="beam absolute -top-56 -left-56 size-112 md:-top-72 md:-left-72 md:size-144"
        style={{ x, y }}
      />
    </div>
  );
}
