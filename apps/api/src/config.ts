
import "dotenv/config";
import { z } from "zod";

function emptyToUndefined(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

const optionalString = z.preprocess(
  emptyToUndefined,
  z.string().min(1).optional()
);

const optionalUrl = z.preprocess(
  emptyToUndefined,
  z.string().url().optional()
);

const configSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),

    PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(4000),

    DATABASE_URL: z
      .string()
      .url()
      .refine(
        (value) =>
          value.startsWith("postgres://") ||
          value.startsWith("postgresql://"),
        "DATABASE_URL must be a PostgreSQL connection URL"
      ),

    GITHUB_WEBHOOK_SECRET: z.string().min(
      32,
      "GITHUB_WEBHOOK_SECRET must contain at least 32 characters"
    ),

    BETTER_AUTH_SECRET: z.string().min(
      32,
      "BETTER_AUTH_SECRET must contain at least 32 characters"
    ),

    BETTER_AUTH_URL: z.string().url(),

    // Existing GitHub OAuth credentials used by Better Auth.
    // Do not replace these with GitHub App credentials.
    GITHUB_CLIENT_ID: z.string().min(1),

    GITHUB_CLIENT_SECRET: z.string().min(1),

    // Separate credentials for Commitopsy's GitHub App.
    GITHUB_APP_SLUG: optionalString.refine(
      (value) =>
        value === undefined ||
        /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(value),
      "GITHUB_APP_SLUG must be a valid GitHub App slug"
    ),

    GITHUB_APP_CLIENT_ID: optionalString,

    GITHUB_APP_CLIENT_SECRET: optionalString,

    GITHUB_APP_PRIVATE_KEY: optionalString,

    GITHUB_APP_OAUTH_CALLBACK_URL: optionalUrl,

    // Incident emails. Off unless both are set.
    RESEND_API_KEY: optionalString,

    ALERT_EMAIL_FROM: optionalString,

    HEALTH_CHECK_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(5_000),

    HEALTH_CHECK_MAX_CONCURRENT_CHECKS: z.coerce
      .number()
      .int()
      .min(1)
      .max(50)
      .default(5),

    HEALTH_CHECK_BATCH_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(500)
      .default(100)
  })
  .superRefine((config, ctx) => {
    if (!config.RESEND_API_KEY !== !config.ALERT_EMAIL_FROM) {
      ctx.addIssue({
        code: "custom",
        path: [config.RESEND_API_KEY ? "ALERT_EMAIL_FROM" : "RESEND_API_KEY"],
        message: "RESEND_API_KEY and ALERT_EMAIL_FROM must be set together"
      });
    }

    const githubAppFields = [
      "GITHUB_APP_SLUG",
      "GITHUB_APP_CLIENT_ID",
      "GITHUB_APP_CLIENT_SECRET",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_APP_OAUTH_CALLBACK_URL"
    ] as const;

    const configuredFields = githubAppFields.filter(
      (field) => config[field] !== undefined
    );

    const allConfigured =
      configuredFields.length === githubAppFields.length;

    if (
      configuredFields.length > 0 &&
      !allConfigured
    ) {
      for (const field of githubAppFields) {
        if (config[field] === undefined) {
          ctx.addIssue({
            code: "custom",
            path: [field],
            message: "Required when GitHub App integration is configured"
          });
        }
      }
    }

    if (
      config.NODE_ENV === "production" &&
      !allConfigured
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_APP_SLUG"],
        message: "GitHub App integration must be configured in production"
      });
    }

    if (
      config.NODE_ENV === "production" &&
      config.GITHUB_APP_OAUTH_CALLBACK_URL &&
      !config.GITHUB_APP_OAUTH_CALLBACK_URL.startsWith("https://")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_APP_OAUTH_CALLBACK_URL"],
        message: "GitHub App OAuth callback must use HTTPS in production"
      });
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env
): AppConfig {
  const result = configSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) =>
          `${issue.path.join(".")}: ${issue.message}`
      )
      .join("; ");

    throw new Error(
      `Invalid application configuration: ${details}`
    );
  }

  return result.data;
}
