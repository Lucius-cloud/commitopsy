import clsx from "clsx";
import type { CSSProperties, ReactNode } from "react";

import type { Investigation } from "../../api/contracts";
import { clock } from "../../ui/time";
import {
  buildAxis,
  buildConnectors,
  type Axis,
  type EvidenceRow
} from "./model";

export const HEALTH_KEY = "health";

// Row height, and where a row's line sits in it. Small screens put the label
// above the line instead of beside it.
const GEOMETRY =
  "[--mid:4.5rem] [--row:5.5rem] md:[--mid:1.75rem] md:[--row:3.5rem]";
const PLOT = "absolute inset-y-0 right-0 left-0 md:left-56";

// On small screens connectors cross the labels, so they pass behind the text.
const labelClass = "relative z-10 max-w-full truncate bg-inherit";

const percent = (value: number) => `${value}%`;

export function Trail({
  investigation,
  rows,
  associated,
  now,
  selected,
  onSelect
}: {
  investigation: Investigation;
  rows: EvidenceRow[];
  associated: Set<string>;
  now: number;
  /** Left out where the evidence opens on another page. */
  selected?: string;
  onSelect: (key: string) => void;
}) {
  const axis = buildAxis(investigation, now);
  const failure = axis.position(axis.failure);
  const checks = investigation.healthChecks.filter(({ checkedAt }) =>
    axis.contains(Date.parse(checkedAt))
  );
  // The first failure has its own label, and "continues" needs the space
  // after it.
  const ticks = axis.ticks.filter(
    (tick) =>
      tick < axis.failure ||
      (tick > axis.failure && !axis.continues && axis.position(tick) < 90)
  );
  const failed = checks.filter(({ outcome }) => outcome === "unhealthy").length;

  return (
    <div className={GEOMETRY}>
      <div className="relative h-7">
        <div className={PLOT}>
          <p
            className="absolute right-0 text-sm font-semibold whitespace-nowrap text-fail"
            style={{ right: percent(100 - failure), paddingRight: 8 }}
          >
            First failure {clock(axis.failure)}
          </p>
        </div>
      </div>

      <div className="relative">
        <ul>
          {rows.map((row) => (
            <li key={row.key}>
              <RowButton
                label={rowLabel(row)}
                note={rowNote(row)}
                pressed={selected === undefined ? undefined : selected === row.key}
                onClick={() => onSelect(row.key)}
              >
                <Mark row={row} axis={axis} strong={associated.has(row.key)} />
              </RowButton>
            </li>
          ))}
          <li>
            <RowButton
              label="Health checks"
              note={`${checks.length - failed} healthy, ${failed} failed`}
              pressed={
                selected === undefined ? undefined : selected === HEALTH_KEY
              }
              onClick={() => onSelect(HEALTH_KEY)}
            >
              {checks.map((check) => (
                <span
                  key={check.id}
                  className="absolute top-(--mid) -translate-1/2"
                  style={{
                    left: percent(axis.position(Date.parse(check.checkedAt)))
                  }}
                >
                  {check.outcome === "healthy" ? (
                    <span className="block h-4 w-0.5 rounded-full bg-line-strong" />
                  ) : (
                    <svg viewBox="0 0 10 10" className="size-2.5 stroke-fail">
                      <path d="m1 1 8 8m0-8-8 8" strokeWidth="2.25" />
                    </svg>
                  )}
                </span>
              ))}
            </RowButton>
          </li>
        </ul>

        <div aria-hidden className={clsx(PLOT, "pointer-events-none")}>
          <div className="trail-reveal absolute inset-0">
            {buildConnectors(rows, axis).map(({ from, to, at, exact }) => {
              const source = rows[from]!;
              // Where the run's own line is nearest to the deployment.
              const joint = Math.min(at, source.end ?? at);
              const left = axis.position(joint);

              return (
                <div
                  key={`${from}-${to}`}
                  className={clsx(
                    "trail-lit absolute rounded-tr-lg border-t-[2.5px] border-r-[2.5px] border-trail",
                    !exact && "border-dashed",
                    joint === at && "rounded-none border-t-0"
                  )}
                  style={{
                    left: percent(left),
                    width: percent(axis.position(at) - left),
                    top: `calc(var(--row) * ${from} + var(--mid))`,
                    height: `calc(var(--row) * ${to - from})`
                  }}
                />
              );
            })}
          </div>
          <div
            className="absolute inset-y-0 border-l-[1.5px] border-fail"
            style={{ left: percent(failure) }}
          />
        </div>
      </div>

      <div aria-hidden className="relative h-8 border-t border-line">
        <div className={clsx(PLOT, "text-sm text-ink-soft")}>
          {ticks.map((tick, index) => (
            <span
              key={tick}
              className={clsx(
                "absolute top-1.5 whitespace-nowrap",
                index > 0 && "-translate-x-1/2",
                index % 2 === 1 && "hidden sm:inline"
              )}
              style={{ left: percent(axis.position(tick)) }}
            >
              {clock(tick)}
            </span>
          ))}
          {axis.continues ? (
            <span className="absolute top-1.5 right-0">continues</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RowButton({
  label,
  note,
  pressed,
  onClick,
  children
}: {
  label: string;
  note: string;
  pressed: boolean | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-controls={pressed === undefined ? undefined : "evidence-details"}
      onClick={onClick}
      className={clsx(
        "relative flex h-(--row) w-full items-start border-t border-line text-left",
        pressed ? "bg-hover" : "bg-(--trail-ground,var(--surface)) hover:bg-hover"
      )}
    >
      <span
        className={clsx(
          "flex w-full min-w-0 flex-col items-start bg-inherit px-2 pt-2 md:h-full md:w-56 md:justify-center md:border-l-[3px] md:py-0",
          pressed ? "md:border-ink" : "md:border-transparent"
        )}
      >
        <span className={clsx(labelClass, pressed && "font-semibold")}>
          {label}
        </span>
        <span className={clsx(labelClass, "text-sm text-ink-soft")}>
          {note}
        </span>
      </span>
      <span aria-hidden className={PLOT}>
        <span className="trail-reveal absolute inset-0">{children}</span>
      </span>
    </button>
  );
}

function rowLabel(row: EvidenceRow): string {
  if (row.kind === "run") return row.run.workflowName ?? "Workflow run";
  return row.environment ? `Deployment to ${row.environment}` : "Deployment";
}

function rowNote(row: EvidenceRow): string {
  if (row.start === null) return "Time not recorded";
  return row.end === null
    ? `${clock(row.start)}, end not recorded`
    : row.end === row.start
      ? clock(row.start)
      : `${clock(row.start)} to ${clock(row.end)}`;
}

function Mark({
  row,
  axis,
  strong
}: {
  row: EvidenceRow;
  axis: Axis;
  strong: boolean;
}) {
  if (row.start === null) return null;

  // An unrecorded end is drawn up to the failure as a dotted line.
  const end = row.end ?? Math.max(row.start, axis.failure);

  if (end < axis.start || row.start > axis.end) {
    return (
      <span
        className={clsx(
          "absolute top-(--mid) -translate-y-1/2 px-2 text-sm text-ink-soft",
          row.start > axis.end && "right-0"
        )}
      >
        {row.start > axis.end ? "Later" : "Earlier"}
      </span>
    );
  }

  const left = axis.position(row.start);
  const line: CSSProperties = {
    left: percent(left),
    width: percent(axis.position(end) - left)
  };
  const dot = "absolute top-(--mid) size-3 -translate-1/2 rounded-full border-2";
  const colour = strong ? "trail-lit border-trail" : "border-line-strong";

  return (
    <>
      <span
        className={clsx(
          "absolute top-(--mid) -translate-y-1/2 border-t-[3px]",
          colour,
          row.end === null && "border-dotted"
        )}
        style={line}
      />
      {axis.contains(row.start) ? (
        <span
          className={clsx(dot, colour, strong ? "bg-trail" : "bg-line-strong")}
          style={{ left: percent(left) }}
        />
      ) : null}
      {row.end !== null && row.end !== row.start && axis.contains(row.end) ? (
        <span
          className={clsx(dot, colour, "bg-(--trail-ground,var(--surface))")}
          style={{ left: percent(axis.position(row.end)) }}
        />
      ) : null}
    </>
  );
}

export function TrailKey() {
  const line = "w-8 shrink-0 border-t-[2.5px]";

  return (
    <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-soft">
      {[
        ["border-trail", "GitHub named the run"],
        ["border-dashed border-trail", "Same commit only"],
        ["border-dotted border-line-strong", "End not recorded"]
      ].map(([style, text]) => (
        <li key={text} className="flex items-center gap-2">
          <span aria-hidden className={clsx(line, style)} />
          {text}
        </li>
      ))}
    </ul>
  );
}
