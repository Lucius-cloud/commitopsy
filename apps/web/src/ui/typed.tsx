import clsx from "clsx";
import { Pause, Play } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";

/** Milliseconds between letters, appearing and going. */
const IN = 26;
const OUT = 11;
const HOLD = 2600;

const isStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Words that pop up letter by letter. Every letter has its place from the
 * start, so nothing around them moves.
 */
function Letters({ text, shown }: { text: string; shown: boolean }) {
  const words = text.split(" ");
  let at = 0;

  return (
    <span aria-hidden data-shown={shown || undefined} className="typed">
      {words.map((word, index) => {
        const start = at;
        at += word.length + 1;

        return (
          <span key={index}>
            {index > 0 ? " " : null}
            <span className="inline-block whitespace-nowrap">
              {[...word].map((letter, offset) => (
                <span
                  key={offset}
                  style={
                    {
                      "--in": `${(start + offset) * IN}ms`,
                      "--out": `${(text.length - start - offset) * OUT}ms`
                    } as CSSProperties
                  }
                >
                  {letter}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Lines already typed since the page was loaded. Once is enough for each. */
const seen = new Set<string>();

/** One line, typed the first time it appears. */
export function Typed({
  text,
  delay = 0,
  className
}: {
  text: string;
  delay?: number;
  className?: string;
}) {
  const [done, setDone] = useState(() => isStill() || seen.has(text));

  useEffect(() => {
    const timer = setTimeout(() => {
      seen.add(text);
      setDone(true);
    }, delay);
    return () => clearTimeout(timer);
  }, [text, delay]);

  return (
    <p className={className}>
      <span className="sr-only">{text}</span>
      <Letters text={text} shown={done} />
    </p>
  );
}

/** Types each line, erases it, and goes on to the next until paused. */
export function TypedLoop({
  lines,
  className
}: {
  lines: string[];
  className?: string;
}) {
  const [still] = useState(isStill);
  const [playing, setPlaying] = useState(!still);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"empty" | "shown" | "erasing">(
    still ? "shown" : "empty"
  );
  const text = lines[index]!;

  useEffect(() => {
    // A pause lets the current line finish, so it never rests on nothing.
    if (still || (phase === "shown" && !playing)) return;

    const [wait, next] = {
      empty: [60, () => setPhase("shown")],
      shown: [text.length * IN + HOLD, () => setPhase("erasing")],
      erasing: [
        text.length * OUT + 240,
        () => {
          setIndex((index + 1) % lines.length);
          setPhase("empty");
        }
      ]
    }[phase] as [number, () => void];
    const timer = setTimeout(next, wait);
    return () => clearTimeout(timer);
  }, [still, playing, phase, index, text, lines.length]);

  return (
    <div className={clsx("flex items-center justify-center gap-2", className)}>
      <p className="sm:whitespace-nowrap">
        <span className="sr-only">{lines[0]}</span>
        <Letters key={index} text={text} shown={phase === "shown"} />
      </p>
      {still ? null : (
        <button
          type="button"
          aria-label={playing ? "Pause the changing line" : "Play the changing line"}
          onClick={() => setPlaying(!playing)}
          className="grid size-11 shrink-0 place-items-center rounded-md text-ink-soft hover:text-ink md:size-8"
        >
          {playing ? (
            <Pause aria-hidden size={14} />
          ) : (
            <Play aria-hidden size={14} />
          )}
        </button>
      )}
    </div>
  );
}
