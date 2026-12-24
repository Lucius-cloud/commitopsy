import clsx from "clsx";

import type { HealthCheck } from "../api/contracts";
import { describeCheck } from "./investigation/wording";
import { clock, dateTime } from "../ui/time";

export function HealthTable({
  checks,
  roles,
  dated = false
}: {
  checks: HealthCheck[];
  /** What some checks did, such as opening an incident. */
  roles?: Map<HealthCheck["id"], string>;
  /** Shows the date too, for lists that span days. */
  dated?: boolean;
}) {
  const heading = "py-2 pr-4 font-normal";
  const cell = "py-2 pr-4";

  return (
    <div
      className="overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label="Health check results"
    >
      <table
        className={clsx(
          "w-full text-left text-sm md:text-base",
          roles && "min-w-120"
        )}
      >
        <thead className="text-sm text-ink-soft">
          <tr>
            <th scope="col" className={heading}>Time</th>
            <th scope="col" className={heading}>Result</th>
            <th scope="col" className={heading}>Response time</th>
            {roles ? <th scope="col" className={heading}>Role</th> : null}
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.id} className="border-t border-line">
              <td className={cell}>
                <time dateTime={check.checkedAt} title={dateTime(check.checkedAt)}>
                  {dated ? dateTime(check.checkedAt) : clock(check.checkedAt)}
                </time>
              </td>
              <td
                className={
                  check.outcome === "unhealthy" ? `${cell} text-fail` : cell
                }
              >
                {describeCheck(check)}
              </td>
              <td className={cell}>{check.latencyMs.toLocaleString()} ms</td>
              {roles ? (
                <td className={`${cell} font-medium`}>{roles.get(check.id)}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
