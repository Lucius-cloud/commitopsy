import clsx from "clsx";
import type { ReactNode } from "react";

/** A card folder with a sheet in it. Its tab says whose file it is. */
export function Folder({
  tab,
  cover,
  open = true,
  children
}: {
  tab: string;
  /** What is on the front. Without one, the folder is always open. */
  cover?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="[perspective:2400px]">
      <p className="folder-tab relative w-fit max-w-[90%] truncate bg-folder py-2 pr-10 pl-4 font-print text-sm md:pl-7">
        {tab}
      </p>
      <div className="relative -mt-px rounded-xl rounded-tl-none bg-folder p-2 shadow-float md:p-3">
        {/* The sheet underneath, not quite straight. */}
        <div
          aria-hidden
          className="absolute inset-3 rotate-[0.35deg] rounded-md bg-hover md:inset-4"
        />
        <div className="relative isolate overflow-hidden rounded-md bg-raised [--trail-ground:var(--raised)]">
          {children}
        </div>
        <Paperclip />
        {cover ? (
          <div
            aria-hidden
            className={clsx(
              "folder-cover pointer-events-none absolute inset-0 z-10 origin-left overflow-hidden rounded-xl rounded-tl-none bg-folder-front",
              open && "is-open"
            )}
          >
            {cover}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const Paperclip = () => (
  <svg
    aria-hidden
    viewBox="0 0 28 72"
    className="absolute -top-4 right-8 h-16 rotate-[4deg] fill-none stroke-line-strong drop-shadow-sm md:right-12"
    strokeWidth="2.75"
    strokeLinecap="round"
  >
    <path
      d="M7 20v34a7 7 0 0 0 14 0V13a10 10 0 0 0-20 0"
      transform="translate(3.5)"
    />
    <path d="M10.500 20a3.500 3.500 0 0 1 8 0v30" />
  </svg>
);
