export interface Email {
  to: string;
  subject: string;
  text: string;

  /** Stops a retry from delivering the same email twice. */
  idempotencyKey: string;
}

/** The provider refused the email, so sending it again can't work. */
export class EmailRejectedError extends Error {
  constructor(public readonly status: number) {
    super(`Email rejected with status ${status}`);
    this.name = "EmailRejectedError";
  }
}

const TIMEOUT_MS = 10_000;

export const createResendSender =
  (config: { apiKey: string; from: string }, request: typeof fetch = fetch) =>
  async ({ idempotencyKey, ...email }: Email): Promise<void> => {
    const response = await request("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify({ from: config.from, ...email }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });

    // The body isn't used, and unread bodies keep the connection busy.
    await response.body?.cancel();

    if (response.ok) return;

    // 429 is a limit that passes. Other 4xx answers mean a wrong key, an
    // unverified sender or a recipient this account may not write to.
    if (response.status < 500 && response.status !== 429) {
      throw new EmailRejectedError(response.status);
    }

    throw new Error(`Email provider answered with ${response.status}`);
  };
