import clsx from "clsx";

import { barcode, type ReceiptLine } from "./lines";

/** A printed receipt. Paper stays white and print stays black in any theme. */
export function Receipt({
  lines,
  className
}: {
  lines: ReceiptLine[];
  className?: string;
}) {
  return (
    <div className={clsx("paper-shadow", className)}>
      <div className="torn bg-paper px-[1.75em] pt-[2em] pb-[3em] font-print text-print">
        {lines.map((line, index) => (
          <Line key={index} line={line} />
        ))}
      </div>
    </div>
  );
}

function Line({ line }: { line: ReceiptLine }) {
  switch (line.kind) {
    case "title":
      return (
        <p className="text-center text-[1.75em] leading-tight wrap-anywhere">
          {line.text}
        </p>
      );
    case "center":
      return (
        <p className="text-center text-balance wrap-anywhere">{line.text}</p>
      );
    case "rule":
      return (
        <div
          aria-hidden
          className="my-[0.75em] border-t-[0.125em] border-dashed border-current opacity-60"
        />
      );
    case "item":
      return (
        <div className={clsx("py-[0.2em]", line.strong && "font-bold")}>
          <p className="flex justify-between gap-[1.5em]">
            <span
              className={clsx(
                "min-w-0 wrap-anywhere",
                line.void && "line-through"
              )}
            >
              {line.left}
            </span>
            {line.right ? <span className="shrink-0">{line.right}</span> : null}
          </p>
          {line.note ? (
            <p className="pl-[2ch] opacity-75 wrap-anywhere">{line.note}</p>
          ) : null}
        </div>
      );
    case "total":
      return (
        <p className="flex justify-between gap-[1em] py-[0.1em] text-[1.5em] leading-tight">
          <span>{line.left}</span>
          <span className="text-right">{line.right}</span>
        </p>
      );
    case "bars":
      return (
        <Barcode value={line.value} className="mt-[0.5em] h-[4em] w-full" />
      );
    case "space":
      return <div aria-hidden className="h-[1.5em]" />;
  }
}

export function Barcode({
  value,
  className
}: {
  value: string;
  className?: string;
}) {
  const { width, bars } = barcode(value);

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${width} 1`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className={clsx("block fill-current", className)}
    >
      {bars.map((bar) => (
        <rect key={bar.x} x={bar.x} width={bar.width} height={1} />
      ))}
    </svg>
  );
}
