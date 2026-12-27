/** A trail that stops short of the failure, as every investigation does. */
export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 text-lg font-semibold tracking-[-0.02em]">
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-6"
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
      >
        <path d="M2 12h9" className="stroke-trail" />
        <path d="m17 9 5 6m0-6-5 6" className="stroke-fail" />
      </svg>
      Commitopsy
    </span>
  );
}
