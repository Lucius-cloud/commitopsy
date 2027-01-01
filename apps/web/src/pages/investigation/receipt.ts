import type { Investigation } from "../../api/contracts";
import type { ReceiptLine } from "../../paper/lines";
import { dateTime, duration } from "../../ui/time";
import { associatedKeys, limitRows, type EvidenceRow } from "./model";
import { describeCheck } from "./wording";

const MOST_ROWS = 6;

/**
 * An incident as an itemised bill. Every line is something recorded, with its
 * time from the first failed check where a price would be. As everywhere, it
 * never names a cause.
 */
export function incidentReceipt(
  investigation: Investigation,
  rows: EvidenceRow[],
  now: number
): ReceiptLine[] {
  const { incident, endpoint, healthChecks, healthCheckEvidence } =
    investigation;
  const failure = Date.parse(incident.startedAt);
  const associated = associatedKeys(investigation);
  const shown = limitRows(rows, associated, MOST_ROWS);

  const changes = shown
    .map((row) => {
      // A run counts from when it began, a deployment from its last report.
      const at = row.kind === "run" ? row.start : row.end;
      const sha = (row.kind === "run" ? row.run.headSha : row.commitSha)?.slice(
        0,
        7
      );
      return { row, at, sha };
    })
    .toSorted((left, right) => (left.at ?? Infinity) - (right.at ?? Infinity))
    .map(({ row, at, sha }): ReceiptLine => {
      const state = lastState(row);
      return {
        kind: "item",
        left: nameOf(row),
        right: at === null ? "no time" : offset(at - failure),
        note: [state, sha ? `commit ${sha}` : null].filter(Boolean).join(", ")
      };
    });

  const first = healthChecks.find(
    ({ id }) => id === healthCheckEvidence.firstFailureResultId
  );
  const ended = incident.recoveredAt ? Date.parse(incident.recoveredAt) : null;
  const linked = shown.find(({ key }) => associated.has(key));
  const commit = (
    linked?.kind === "run" ? linked.run.headSha : linked?.commitSha
  )?.slice(0, 7);
  const leads = linkedBefore(rows, associated, failure);
  const lead = leads.at(-1);
  // When several fit equally well, none of them is singled out.
  const unclear =
    leads.length > 1 &&
    [
      investigation.correlation,
      investigation.workflowEvidence.association
    ].some(({ outcome }) => outcome === "ambiguous");

  return [
    { kind: "title", text: "COMMITOPSY" },
    { kind: "center", text: endpoint.name },
    { kind: "center", text: dateTime(incident.startedAt) },
    { kind: "rule" },
    ...(changes.length > 0
      ? changes
      : [{ kind: "item", left: "Changes", right: "none recorded" } as const]),
    ...(shown.length < rows.length
      ? [
          {
            kind: "item",
            left: "Earlier changes",
            right: `${rows.length - shown.length} more`
          } as const
        ]
      : []),
    { kind: "rule" },
    {
      kind: "item",
      left: "First failed check",
      right: "00:00",
      strong: true,
      ...(first ? { note: describeCheck(first) } : {})
    },
    {
      kind: "item",
      left: "Second failed check",
      right: offset(Date.parse(incident.detectedAt) - failure)
    },
    ...(ended === null
      ? []
      : [
          {
            kind: "item",
            left: "First healthy check",
            right: offset(ended - failure)
          } as const
        ]),
    { kind: "rule" },
    {
      kind: "total",
      left: ended === null ? "SO FAR" : "OUTAGE",
      right: duration((ended ?? now) - failure).toUpperCase()
    },
    ...(lead
      ? [
          {
            kind: "item",
            left: "Check first",
            strong: true,
            ...(unclear
              ? {
                  right: `${leads.length} deployments`,
                  note: "Too close to call"
                }
              : { right: offset(lead.at - failure), note: nameOf(lead.row) })
          } as const
        ]
      : []),
    { kind: "item", left: "Cause", right: "not established" },
    { kind: "item", left: "Blame", right: "not included" },
    { kind: "rule" },
    { kind: "center", text: goodbye(shown) },
    ...(commit
      ? [
          { kind: "bars", value: commit } as const,
          { kind: "center", text: commit } as const
        ]
      : [])
  ];
}

const nameOf = (row: EvidenceRow) =>
  row.kind === "run"
    ? (row.run.workflowName ?? "Workflow run")
    : row.environment
      ? `Deployed to ${row.environment}`
      : "Deployment";

/**
 * Where to start looking: the deployments linked to the failure that came
 * before it, oldest first. That is an order to read in, not a cause.
 */
const linkedBefore = (
  rows: EvidenceRow[],
  associated: Set<string>,
  failure: number
) =>
  rows
    .flatMap((row) =>
      row.kind === "deployment" &&
      associated.has(row.key) &&
      row.end !== null &&
      row.end <= failure
        ? [{ row, at: row.end }]
        : []
    )
    .toSorted((left, right) => left.at - right.at);

const lastState = (row: EvidenceRow) => {
  const state =
    row.kind === "run"
      ? row.run.conclusionAtIncident
      : row.statuses
          .toSorted((left, right) =>
            (left.occurredAt ?? "").localeCompare(right.occurredAt ?? "")
          )
          .at(-1)?.state;
  return state?.replaceAll("_", " ") ?? null;
};

/** Only says Friday when a deployment really was on one. */
const goodbye = (rows: EvidenceRow[]) =>
  rows.some(
    (row) =>
      row.kind === "deployment" &&
      row.end !== null &&
      new Date(row.end).getDay() === 5
  )
    ? "Thank you for shipping on a Friday"
    : "Keep this for your postmortem";

/** Such as "-03:00", or "+1:05:00" past an hour. */
export function offset(milliseconds: number): string {
  const seconds = Math.round(Math.abs(milliseconds) / 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  const sign = seconds === 0 ? "" : milliseconds < 0 ? "-" : "+";
  const hours = Math.floor(seconds / 3600);
  const rest = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return sign + (hours > 0 ? `${hours}:${rest}` : rest);
}
