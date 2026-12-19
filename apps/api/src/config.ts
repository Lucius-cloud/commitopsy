
import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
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

  GITHUB_CLIENT_ID: z.string().min(1),

  GITHUB_CLIENT_SECRET: z.string().min(1),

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
