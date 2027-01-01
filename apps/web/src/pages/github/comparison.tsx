import clsx from "clsx";

import { Perch } from "../../guide/guide";
import type { ReceiptLine } from "../../paper/lines";
import { Receipt } from "../../paper/receipt";

const missing = (left: string): ReceiptLine => ({
  kind: "item",
  left,
  right: "no record"
});
const receipt = (
  changes: ReceiptLine[],
  leads: number,
  ending: ReceiptLine[]
): ReceiptLine[] => [
  { kind: "item", left: "checkout", right: "Fri 13 Nov" },
  { kind: "item", left: "production", right: "16:52" },
  { kind: "rule" },
  ...changes,
  { kind: "rule" },
  { kind: "item", left: "First failed check", right: "00:00", strong: true },
  { kind: "item", left: "Second failed check", right: "+01:00", strong: true },
  { kind: "rule" },
  { kind: "total", left: "LEADS", right: String(leads) },
  ...ending
];

const RECEIPTS = [
  {
    title: "Without GitHub",
    text: "You know it broke, and when.",
    lines: receipt(
      [missing("Commits"), missing("Workflow runs"), missing("Deployments")],
      0,
      [
        missing("Check first"),
        { kind: "item", left: "Cause", right: "not included" }
      ]
    )
  },
  {
    title: "With GitHub",
    text: "You also see where to look first.",
    lines: receipt(
      [
        { kind: "item", left: "Commit 4f2c9d1", right: "-13:00" },
        { kind: "item", left: "Deploy run started", right: "-08:30" },
        { kind: "item", left: "Deployment finished", right: "-03:00" }
      ],
      3,
      [
        {
          kind: "item",
          left: "Check first",
          right: "-03:00",
          note: "The deployment",
          strong: true
        },
        { kind: "item", left: "Cause", right: "yours to confirm" }
      ]
    )
  }
];

/** What connecting is for, as the two receipts the same outage leaves. */
export function Comparison() {
  return (
    <section
      aria-labelledby="comparison-title"
      className="border-t border-line py-10 md:py-14"
    >
      <h2 id="comparison-title" className="text-xl font-semibold">
        The same outage, twice
      </h2>
      <p className="mt-2 max-w-xl text-pretty text-ink-soft">
        A made-up example. Both receipts are for one failed service.
      </p>
      <ul className="mt-10 grid max-w-4xl gap-x-16 gap-y-14 md:grid-cols-2">
        {RECEIPTS.map(({ title, text, lines }, index) => (
          <li key={title} className="relative">
            {index === 1 ? (
              <Perch
                says="This one is the whole reason to connect."
                className="absolute top-0 left-[86%] lg:top-6"
              />
            ) : null}
            <h3 className="text-lg font-semibold">{title}</h3>
            <p className="mt-1 text-ink-soft">{text}</p>
            <div
              className={clsx(
                "mt-6 max-w-88",
                index === 0 ? "-rotate-1" : "rotate-1"
              )}
            >
              <div className="feed text-sm">
                <Receipt lines={lines} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
