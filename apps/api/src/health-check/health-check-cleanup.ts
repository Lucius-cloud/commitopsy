export interface HealthCheckCleanupOptions {
  repository: {
    deleteOldResults(olderThan: Date): Promise<number>;
  };
  retentionMs?: number;
  intervalMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes old health checks, so that they don't fill the database. Those
 * around an incident are kept, because they are its evidence.
 */
export class HealthCheckCleanup {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly options: HealthCheckCleanupOptions) {}

  start(): void {
    if (this.timer) return;

    this.timer = setInterval(
      () => void this.run(),
      this.options.intervalMs ?? DAY_MS / 4
    );
    void this.run();
  }

  /** Stops further rounds and waits for the current one. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  /** Deletes everything that is due. Never rejects. */
  run(): Promise<void> {
    this.running ??= this.deleteDue()
      .catch((error: unknown) =>
        console.error(
          JSON.stringify({
            level: "error",
            message: "Health-check cleanup failed",
            errorName: error instanceof Error ? error.name : "UnknownError"
          })
        )
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async deleteDue(): Promise<void> {
    const { repository, retentionMs = 14 * DAY_MS } = this.options;
    const olderThan = new Date(Date.now() - retentionMs);

    // In parts, so that no single statement blocks the checks for long.
    while (
      !this.stopped &&
      (await repository.deleteOldResults(olderThan)) > 0
    );
  }
}
