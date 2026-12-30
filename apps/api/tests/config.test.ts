
import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";

const validBaseConfig: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  DATABASE_URL:
    "postgres://commitopsy_dev:commitopsy_dev_local_only@127.0.0.1:5433/commitopsy_dev",
  GITHUB_WEBHOOK_SECRET: "a".repeat(64),
  BETTER_AUTH_SECRET: "b".repeat(64),
  BETTER_AUTH_URL: "http://localhost:4000",
  GITHUB_CLIENT_ID: "existing-oauth-client-id",
  GITHUB_CLIENT_SECRET: "existing-oauth-client-secret"
};

describe("application configuration", () => {
  it("loads development configuration without GitHub App credentials", () => {
    const config = loadConfig(validBaseConfig);

    expect(config.GITHUB_APP_SLUG).toBeUndefined();
    expect(config.GITHUB_APP_CLIENT_ID).toBeUndefined();
    expect(config.GITHUB_APP_CLIENT_SECRET).toBeUndefined();
    expect(config.GITHUB_APP_PRIVATE_KEY).toBeUndefined();
    expect(config.GITHUB_APP_OAUTH_CALLBACK_URL).toBeUndefined();
  });

  it("needs both settings for incident emails, or neither", () => {
    const RESEND_API_KEY = "test-key";
    const ALERT_EMAIL_FROM = "Commitopsy <alerts@example.com>";

    expect(
      loadConfig({ ...validBaseConfig, RESEND_API_KEY, ALERT_EMAIL_FROM })
    ).toMatchObject({ RESEND_API_KEY, ALERT_EMAIL_FROM });
    expect(() => loadConfig({ ...validBaseConfig, RESEND_API_KEY })).toThrow(
      "ALERT_EMAIL_FROM"
    );
    expect(() => loadConfig({ ...validBaseConfig, ALERT_EMAIL_FROM })).toThrow(
      "RESEND_API_KEY"
    );
  });

  it("accepts a complete GitHub App configuration", () => {
    const config = loadConfig({
      ...validBaseConfig,
      GITHUB_APP_SLUG: "commitopsy",
      GITHUB_APP_CLIENT_ID: "app-client-id",
      GITHUB_APP_CLIENT_SECRET: "app-client-secret",
      GITHUB_APP_PRIVATE_KEY:
  "-----BEGIN RSA PRIVATE KEY-----\nplaceholder\n-----END RSA PRIVATE KEY-----",
      GITHUB_APP_OAUTH_CALLBACK_URL:
        "http://localhost:4000/api/github-app/oauth/callback"
    });

    expect(config.GITHUB_APP_SLUG).toBe("commitopsy");
    expect(config.GITHUB_APP_CLIENT_ID).toBe("app-client-id");
  });

  it("rejects partially configured GitHub App credentials", () => {
    expect(() =>
      loadConfig({
        ...validBaseConfig,
        GITHUB_APP_SLUG: "commitopsy",
        GITHUB_APP_CLIENT_ID: "app-client-id"
      })
    ).toThrow("Invalid application configuration");
  });

  it("requires the GitHub App private key when App integration is configured", () => {
  expect(() =>
    loadConfig({
      ...validBaseConfig,
      GITHUB_APP_SLUG: "commitopsy",
      GITHUB_APP_CLIENT_ID: "app-client-id",
      GITHUB_APP_CLIENT_SECRET: "app-client-secret",
      GITHUB_APP_OAUTH_CALLBACK_URL:
        "http://localhost:4000/api/github-app/oauth/callback"
    })
  ).toThrow("Invalid application configuration");
});

  it("requires GitHub App credentials in production", () => {
    expect(() =>
      loadConfig({
        ...validBaseConfig,
        NODE_ENV: "production"
      })
    ).toThrow("Invalid application configuration");
  });

  it("requires HTTPS for the production OAuth callback", () => {
    expect(() =>
      loadConfig({
        ...validBaseConfig,
        NODE_ENV: "production",
        GITHUB_APP_SLUG: "commitopsy",
        GITHUB_APP_CLIENT_ID: "app-client-id",
        GITHUB_APP_CLIENT_SECRET: "app-client-secret",
        GITHUB_APP_OAUTH_CALLBACK_URL:
          "http://api.example.com/api/github-app/oauth/callback"
      })
    ).toThrow("Invalid application configuration");
  });

  it("treats blank optional GitHub App values as unconfigured", () => {
    const config = loadConfig({
      ...validBaseConfig,
      GITHUB_APP_SLUG: "",
      GITHUB_APP_CLIENT_ID: "",
      GITHUB_APP_CLIENT_SECRET: "",
      GITHUB_APP_PRIVATE_KEY: "",
      GITHUB_APP_OAUTH_CALLBACK_URL: ""
    });

    expect(config.GITHUB_APP_SLUG).toBeUndefined();
  });
});
