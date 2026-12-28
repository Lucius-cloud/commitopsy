import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Words } from "./words";

/** One dry line at a time. The button gives another. */
export function Quips({ lines }: { lines: string[] }) {
  const [asked, setAsked] = useState(0);
  const line = lines[asked % lines.length]!;

  return (
    <div className="flex items-start gap-1">
      <p aria-live="polite" className="py-1.5">
        <Words key={line}>{line}</Words>
      </p>
      {lines.length > 1 ? (
        <button
          type="button"
          onClick={() => setAsked(asked + 1)}
          className="group grid size-11 shrink-0 place-items-center rounded-lg hover:text-ink md:size-10"
        >
          <RefreshCw
            aria-hidden
            size={16}
            className="transition-transform duration-300 ease-out group-active:motion-safe:rotate-180"
          />
          <span className="sr-only">Another remark</span>
        </button>
      ) : null}
    </div>
  );
}
