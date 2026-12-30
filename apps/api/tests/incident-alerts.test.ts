import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { composeIncidentEmail } from "../src/alerts/incident-email.js";
import { IncidentAlerts } from "../src/alerts/incident-alerts.js";
import {
  createResendSender,
  EmailRejectedError
} from "../src/alerts/resend.js";
import type { IncidentAlert } from "../src/db/incident-alert-repository.js";

const opened: IncidentAlert = {
  kind: "opened",
  incidentId: 7,
  recipient: "owner@example.com",
  workspaceId: "workspace-1",
  workspaceName: "Acme",
  endpointName: "Checkout API",
  endpointUrl: "https://shop.example.com/health?key=private",
  startedAt: new Date("2026-12-30T10:00:00Z"),
  recoveredAt: null,
  failureCode: "http_error",
  httpStatus: 503
};
const resolved: IncidentAlert = {
  ...opened,
  kind: "resolved",
  recoveredAt: new Date("2026-12-30T11:05:00Z")
};
const appUrl = "https://commitopsy.example";

describe("incident email", () => {
  it("states what failed and links to the incident", () => {
    const { subject, text } = composeIncidentEmail(opened, appUrl);

    expect(subject).toBe("Failing: Checkout API");
    expect(text).toContain("Checkout API (shop.example.com) failed two checks");
    expect(text).toContain("It answered with HTTP 503.");
    expect(text).toContain("10:00:00 UTC");
    expect(text).toContain(
      "https://commitopsy.example/w/workspace-1/incidents/7"
    );
  });

  it("leaves out the full address, which can hold a key", () => {
    expect(composeIncidentEmail(opened, appUrl).text).not.toContain("private");
  });

  it("states how long a closed incident lasted", () => {
    const { subject, text } = composeIncidentEmail(resolved, appUrl);

    expect(subject).toBe("Recovered: Checkout API");
    expect(text).toContain("Duration: 1 h 5 min");
  });

  it("keeps the subject on one line", () => {
    expect(
      composeIncidentEmail({ ...opened, endpointName: "A\r\nB" }, appUrl)
        .subject
    ).toBe("Failing: A B");
  });
});

describe("Resend", () => {
  const email = {
    to: "owner@example.com",
    subject: "Subject",
    text: "Text",
    idempotencyKey: "incident-7-opened"
  };
  const send = (status: number) => {
    const request = vi.fn<typeof fetch>(
      async () => new Response("{}", { status })
    );
    const sender = createResendSender(
      { apiKey: "test-key", from: "Commitopsy <alerts@example.com>" },
      request
    );
    return { request, sent: sender(email) };
  };

  it("sends the email with a key that prevents duplicates", async () => {
    const { request, sent } = send(200);
    await sent;

    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer test-key",
      "Idempotency-Key": "incident-7-opened"
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      from: "Commitopsy <alerts@example.com>",
      to: "owner@example.com",
      subject: "Subject",
      text: "Text"
    });
  });

  it.each([401, 403, 422])("treats %i as final", async (status) => {
    await expect(send(status).sent).rejects.toBeInstanceOf(EmailRejectedError);
  });

  it.each([429, 500])("treats %i as temporary", async (status) => {
    const error: unknown = await send(status).sent.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(EmailRejectedError);
  });
});

describe("incident alerts", () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    log = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    log.mockRestore();
  });

  const setup = (alerts: IncidentAlert[], send = vi.fn(async () => {})) => {
    const queue = [...alerts];
    const repository = {
      claimNext: vi.fn(async (kind: IncidentAlert["kind"]) => {
        const index = queue.findIndex((alert) => alert.kind === kind);
        return index < 0 ? null : queue.splice(index, 1)[0]!;
      }),
      release: vi.fn(async (alert: IncidentAlert) => {
        queue.push(alert);
      })
    };
    return {
      repository,
      send,
      service: new IncidentAlerts({
        repository,
        send,
        appUrl,
        pollingIntervalMs: 1_000
      })
    };
  };

  it("sends every alert that is due", async () => {
    const { send, service } = setup([opened, resolved]);
    await service.run();

    expect(send.mock.calls).toMatchObject([
      [{ to: "owner@example.com", idempotencyKey: "incident-7-opened" }],
      [{ to: "owner@example.com", idempotencyKey: "incident-7-resolved" }]
    ]);
  });

  it("tries again after a temporary failure", async () => {
    const send = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("owner@example.com unreachable"))
      .mockResolvedValue();
    const { repository, service } = setup([opened], send);

    await service.run();
    expect(send).toHaveBeenCalledTimes(1);
    expect(repository.release).toHaveBeenCalledWith(opened);
    // Error messages can contain addresses.
    expect(log.mock.calls.flat().join()).not.toContain("owner@example.com");

    await service.run();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not repeat a refused email, and continues with the next", async () => {
    const send = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new EmailRejectedError(403))
      .mockResolvedValue();
    const { repository, service } = setup(
      [opened, { ...opened, incidentId: 8 }],
      send
    );

    await service.run();
    expect(send).toHaveBeenCalledTimes(2);
    expect(repository.release).not.toHaveBeenCalled();
  });

  it("survives a database failure", async () => {
    const { repository, service } = setup([]);
    repository.claimNext.mockRejectedValueOnce(new Error("offline"));
    await expect(service.run()).resolves.toBeUndefined();
  });

  it("looks for alerts until it is stopped", async () => {
    vi.useFakeTimers();
    const { repository, service } = setup([]);
    service.start();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(repository.claimNext).toHaveBeenCalledTimes(4);

    await service.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(repository.claimNext).toHaveBeenCalledTimes(4);
  });
});
