import clsx from "clsx";
import { ChevronDown } from "lucide-react";

import type { DeploymentCandidate, Investigation } from "../../api/contracts";
import { dateTime, duration } from "../../ui/time";
import {
  describeCheckedRule,
  describeDecision,
  describeVerdict,
  oneCheckAway,
  timingFinding
} from "./wording";

/**
 * Every deployment near the failure, as a tag with its inspection on it. The
 * API decides; this only shows each check it made and what came of it.
 */
export function Decision({ investigation }: { investigation: Investigation }) {
  const { candidates, truncated } = investigation.deploymentDecision;

  if (candidates.length === 0) {
    return (
      <p className="flex min-h-28 max-w-2xl items-center rounded-lg border-2 border-dashed border-line-strong px-6 py-4 text-lg text-balance">
        {timingFinding(investigation).text}
      </p>
    );
  }

  return (
    <>
      <ul className="space-y-4">
        {candidates.map((candidate, index) => (
          <li key={`${candidate.deploymentId}-${index}`}>
            <Tag
              candidate={candidate}
              investigation={investigation}
              open={index === 0}
            />
          </li>
        ))}
      </ul>
      {truncated ? (
        <p className="mt-4 text-ink-soft">
          Only the nearest deployments are shown.
        </p>
      ) : null}
      <p className="mt-6 max-w-2xl text-lg font-semibold text-pretty">
        {describeDecision(investigation)}
      </p>
    </>
  );
}

const STAMPS: Record<string, string> = {
  fits: "border-trail text-trail",
  ruled_out: "border-ink-soft text-ink-soft",
  unclear: "border-dashed border-ink text-ink"
};

function Tag({
  candidate,
  investigation,
  open
}: {
  candidate: DeploymentCandidate;
  investigation: Investigation;
  open: boolean;
}) {
  const { environment, reportedAt, goingOut, commitSha, verdict, checks } =
    candidate;
  const gap =
    reportedAt === null || goingOut
      ? null
      : Date.parse(investigation.incident.startedAt) - Date.parse(reportedAt);
  const settled = checks.filter(({ outcome }) => outcome !== "passed");
  // A failed check says more than one that couldn't be made.
  const reason =
    settled.find(({ outcome }) => outcome === "failed") ?? settled[0];
  const stamp = STAMPS[verdict] ?? STAMPS.unclear;

  return (
    <div data-theme="light" className="paper-shadow relative">
      <details
        open={open}
        className="parcel-tag group bg-paper text-ink [&_summary::-webkit-details-marker]:hidden"
      >
        <summary className="flex min-h-22 cursor-pointer list-none items-center gap-4 py-4 pr-4 pl-15 -outline-offset-4 md:pr-6 md:pl-18">
          <span className="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-3 md:flex-row md:items-center md:justify-between">
            <span className="min-w-0">
              <span className="block text-lg font-semibold wrap-anywhere">
                {environment ? `Deployed to ${environment}` : "Deployment"}
                {gap === null ? null : (
                  <span className="font-normal text-ink-soft">
                    ,{" "}
                    <span className="inline-block whitespace-nowrap">
                      {duration(Math.abs(gap))} {gap < 0 ? "after" : "before"}
                    </span>
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-ink-soft">
                {goingOut ? "It was going out when the failure began. " : null}
                {reason
                  ? describeCheckedRule(reason, candidate, investigation).text
                  : `Passed all ${checks.length} checks.`}
              </span>
            </span>
            <span className="flex shrink-0 flex-row-reverse flex-wrap items-center justify-end gap-x-4 gap-y-2 md:flex-row">
              {oneCheckAway(candidate, investigation) ? (
                <span className="font-hand text-2xl leading-none whitespace-nowrap">
                  one check away
                </span>
              ) : null}
              <span
                className={clsx(
                  "-rotate-3 rounded-md border-[3px] px-3 py-0.5 text-lg font-semibold whitespace-nowrap",
                  stamp
                )}
              >
                {describeVerdict(verdict)}
              </span>
            </span>
          </span>
          <ChevronDown
            aria-hidden
            size={20}
            className="shrink-0 transition-transform duration-150 ease-out group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="border-t border-dashed border-line-strong pt-4 pr-4 pb-5 pl-15 md:pr-6 md:pl-18">
          <ol className="space-y-3">
            {checks.map((item, index) => {
              const { name, text } = describeCheckedRule(
                item,
                candidate,
                investigation
              );
              return (
                <li
                  key={item.check}
                  className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 md:grid-cols-[1.5rem_15rem_minmax(0,1fr)]"
                >
                  <PenMark outcome={item.outcome} delay={index * 45} />
                  <span className="font-medium">{name}</span>
                  <span className="col-start-2 text-ink-soft md:col-start-3">
                    {text}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="mt-4 font-print text-sm text-ink-soft wrap-anywhere">
            {candidate.repositoryFullName}
            {commitSha ? `, commit ${commitSha.slice(0, 7)}` : null}
            {reportedAt ? `, ${dateTime(reportedAt)}` : null}
          </p>
        </div>
      </details>
      <Twine ring={stamp} />
    </div>
  );
}

/** The reinforced hole, and the twine it once hung from. */
const Twine = ({ ring }: { ring: string | undefined }) => (
  <span aria-hidden className="pointer-events-none absolute top-8 left-4">
    <svg
      viewBox="0 0 48 40"
      className="absolute -top-7 -left-6 h-10 overflow-visible fill-none stroke-line-strong"
      strokeWidth="1.75"
      strokeLinecap="round"
    >
      <path d="M36 38C26 30 12 30 8 20S16 2 24 8s4 20 12 30" />
      <path d="M8 20C4 24 0 24-4 21" />
    </svg>
    <span className={clsx("absolute size-6 rounded-full border-4", ring)} />
  </span>
);

const MARKS: Record<string, string[]> = {
  passed: ["M4 13.5 9.5 19C12 13 15.5 8 21 4"],
  failed: ["M5 5c4 5 9 10 14 14", "M19 4C14 9 9 14 4.5 20"]
};

/** A mark made with a pen, in the order the checks are read. */
function PenMark({ outcome, delay }: { outcome: string; delay: number }) {
  const strokes = MARKS[outcome];

  return (
    <span className="row-span-2 md:row-span-1">
      <span className="sr-only">
        {outcome === "passed"
          ? "Passed: "
          : outcome === "failed"
            ? "Failed: "
            : "Not known: "}
      </span>
      {strokes ? (
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className={clsx(
            "size-6 fill-none",
            outcome === "failed" ? "stroke-fail" : "stroke-ink"
          )}
          strokeWidth="2.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {strokes.map((d, index) => (
            <path
              key={d}
              d={d}
              pathLength={1}
              className="pen-stroke"
              style={{ animationDelay: `${delay + index * 90}ms` }}
            />
          ))}
        </svg>
      ) : (
        <span aria-hidden className="block text-center font-hand text-3xl/6">
          ?
        </span>
      )}
    </span>
  );
}
