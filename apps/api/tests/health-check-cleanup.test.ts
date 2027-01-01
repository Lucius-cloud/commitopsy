import { afterEach, describe, expect, it, vi } from "vitest";

import { HealthCheckCleanup } from "../src/health-check/health-check-cleanup.js";

const DAY = 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const repositoryOf = (...deleted: number[]) => ({
  deleteOldResults: vi.fn(async (_olderThan: Date) => deleted.shift() ?? 0)
});

describe("health-check cleanup", () => {
  it("deletes in parts until nothing older than 14 days is left", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-30T00:00:00Z") });
    const repository = repositoryOf(5_000, 20);

    await new HealthCheckCleanup({ repository }).run();

    expect(repository.deleteOldResults.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [new Date("2026-12-16T00:00:00Z")])
    );
  });

  it("runs at the start, then again every 6 hours, until stopped", async () => {
    vi.useFakeTimers();
    const repository = repositoryOf();
    const cleanup = new HealthCheckCleanup({ repository });

    cleanup.start();
    cleanup.start();
    await vi.advanceTimersByTimeAsync(DAY);
    expect(repository.deleteOldResults).toHaveBeenCalledTimes(5);

    await cleanup.stop();
    await vi.advanceTimersByTimeAsync(DAY);
    expect(repository.deleteOldResults).toHaveBeenCalledTimes(5);
  });

  it("carries on after a failure, and logs no details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const repository = repositoryOf();
    repository.deleteOldResults.mockRejectedValueOnce(new Error("secret"));
    const cleanup = new HealthCheckCleanup({ repository });

    await cleanup.run();
    await cleanup.run();

    expect(repository.deleteOldResults).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0])).not.toContain("secret");
  });
});
