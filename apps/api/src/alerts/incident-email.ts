import type { IncidentAlert } from "../db/incident-alert-repository.js";

const REASONS: Record<string, string> = {
  invalid_url: "The address isn't valid.",
  blocked_address: "The address leads to a private network.",
  dns_timeout: "Looking up the address took too long.",
  dns_resolution_failed: "The address couldn't be found.",
  connection_timeout: "It took too long to answer.",
  tls_error: "The secure connection failed.",
  connection_failed: "The connection failed.",
  invalid_response: "The answer couldn't be read.",
  redirect_not_followed: "It redirected instead of answering."
};

const time = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC"
});

const describeReason = ({ httpStatus, failureCode }: IncidentAlert) =>
  failureCode === "http_error" && httpStatus !== null
    ? `It answered with HTTP ${httpStatus}.`
    : (REASONS[failureCode ?? ""] ?? "The check failed.");

function describeDuration(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);

  if (minutes < 1) return "less than a minute";
  if (minutes === 1) return "1 minute";
  if (minutes < 60) return `${minutes} minutes`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} h${rest ? ` ${rest} min` : ""}`;
}

/**
 * Plain text, so names chosen by people can't add markup. States what was
 * measured and never what caused it.
 */
export function composeIncidentEmail(alert: IncidentAlert, appUrl: string) {
  // A name may contain line breaks. A subject may not.
  const name = alert.endpointName.replace(/\s+/g, " ");
  const link = new URL(
    `/w/${alert.workspaceId}/incidents/${alert.incidentId}`,
    appUrl
  ).href;
  const footer = `You get this because you own "${alert.workspaceName}" on Commitopsy.`;
  const host = new URL(alert.endpointUrl).host;
  const started = `${time.format(alert.startedAt)} UTC`;

  if (alert.kind === "resolved" && alert.recoveredAt) {
    const duration = describeDuration(
      alert.recoveredAt.getTime() - alert.startedAt.getTime()
    );

    return {
      subject: `Recovered: ${name}`,
      text: [
        `${name} (${host}) passed two checks in a row, so the incident is closed.`,
        `First failure: ${started}\nBack since: ${time.format(alert.recoveredAt)} UTC\nDuration: ${duration}`,
        `See what changed before it failed:\n${link}`,
        footer
      ].join("\n\n")
    };
  }

  return {
    subject: `Failing: ${name}`,
    text: [
      `${name} (${host}) failed two checks in a row.`,
      `First failure: ${started}\nReason: ${describeReason(alert)}`,
      `See what changed before it failed:\n${link}`,
      footer
    ].join("\n\n")
  };
}
