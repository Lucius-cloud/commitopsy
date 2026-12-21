import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createGithubAppConnectionStateMaterial,
  createGithubAppPkcePair,
  hashGithubAppConnectionState,
  GITHUB_APP_CONNECTION_STATE_TTL_MS
} from "../src/github/app-connection-state.js";

describe("GitHub App connection state cryptography", () => {
  it("generates a cryptographically random browser state and SHA-256 hash", () => {
    const material = createGithubAppConnectionStateMaterial();

    expect(material.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(material.stateHash).toMatch(/^[a-f0-9]{64}$/);

    expect(material.stateHash).toBe(
      createHash("sha256")
        .update(material.state, "utf8")
        .digest("hex")
    );

    expect(material.stateHash).not.toBe(material.state);
  });

  it("generates different state values for independent authorization attempts", () => {
    const first = createGithubAppConnectionStateMaterial();
    const second = createGithubAppConnectionStateMaterial();

    expect(first.state).not.toBe(second.state);
    expect(first.stateHash).not.toBe(second.stateHash);
  });

  it("sets the configured authorization-state lifetime", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");

    const material =
      createGithubAppConnectionStateMaterial(now);

    expect(material.expiresAt.toISOString()).toBe(
      new Date(
        now.getTime() + GITHUB_APP_CONNECTION_STATE_TTL_MS
      ).toISOString()
    );
  });

  it("does not mutate the supplied creation date", () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const originalTime = now.getTime();

    createGithubAppConnectionStateMaterial(now);

    expect(now.getTime()).toBe(originalTime);
  });

  it("rejects an invalid creation date", () => {
    expect(() =>
      createGithubAppConnectionStateMaterial(
        new Date(Number.NaN)
      )
    ).toThrow("Invalid connection-state creation time");
  });

  it("rejects malformed browser state before hashing", () => {
    expect(() =>
      hashGithubAppConnectionState("short")
    ).toThrow("Invalid GitHub App connection state");

    expect(() =>
      hashGithubAppConnectionState("a".repeat(42))
    ).toThrow("Invalid GitHub App connection state");

    expect(() =>
      hashGithubAppConnectionState("a".repeat(43) + "=")
    ).toThrow("Invalid GitHub App connection state");
  });

  it("generates a valid PKCE verifier and S256 challenge", () => {
    const pair = createGithubAppPkcePair();

    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const expectedChallenge = createHash("sha256")
      .update(pair.verifier, "utf8")
      .digest("base64url");

    expect(pair.challenge).toBe(expectedChallenge);
  });

  it("generates independent PKCE pairs", () => {
    const first = createGithubAppPkcePair();
    const second = createGithubAppPkcePair();

    expect(first.verifier).not.toBe(second.verifier);
    expect(first.challenge).not.toBe(second.challenge);
  });

  it("does not expose the PKCE verifier as the challenge", () => {
    const pair = createGithubAppPkcePair();

    expect(pair.challenge).not.toBe(pair.verifier);
  });
});