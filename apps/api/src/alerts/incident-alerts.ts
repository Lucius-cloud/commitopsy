import type {
  DrizzleIncidentAlertRepository,
  IncidentAlert
} from "../db/incident-alert-repository.js";
import { composeIncidentEmail } from "./incident-email.js";
import { EmailRejectedError, type Email } from "./resend.js";

export interface IncidentAlertsOptions {
  repository: Pick<DrizzleIncidentAlertRepository, "claimNext" | "release">;
  send: (email: Email) => Promise<void>;
  appUrl: string;
  pollingIntervalMs?: number;
}

/** Emails workspace owners when an incident opens and when it closes. */
export class IncidentAlerts {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly options: IncidentAlertsOptions) {}

  start(): void {
    this.timer ??= setInterval(
      () => void this.run(),
      this.options.pollingIntervalMs ?? 30_000
    );
  }

  /** Stops further alerts and waits for the one being sent. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  /** Sends everything that is due. Never rejects. */
  run(): Promise<void> {
    this.running ??= this.sendDue()
      .catch((error: unknown) => logFailure(error))
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async sendDue(): Promise<void> {
    const { repository } = this.options;

    for (const kind of ["opened", "resolved"] as const) {
      while (!this.stopped) {
        const alert = await repository.claimNext(kind);
        if (!alert) break;
        await this.deliver(alert);
      }
    }
  }

  private async deliver(alert: IncidentAlert): Promise<void> {
    const { appUrl, repository, send } = this.options;

    try {
      await send({
        ...composeIncidentEmail(alert, appUrl),
        to: alert.recipient,
        idempotencyKey: `incident-${alert.incidentId}-${alert.kind}`
      });
    } catch (error) {
      if (error instanceof EmailRejectedError) {
        logFailure(error, error.status);
        return;
      }

      await repository.release(alert);
      // Ends this round. The next one tries again.
      throw error;
    }
  }
}

/** Leaves out messages, which can contain addresses. */
const logFailure = (error: unknown, status?: number) =>
  console.error(
    JSON.stringify({
      level: "error",
      message: "Incident alert failed",
      errorName: error instanceof Error ? error.name : "UnknownError",
      status
    })
  );
