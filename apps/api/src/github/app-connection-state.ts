import {
  createHash,
  randomBytes
} from "node:crypto";

export const GITHUB_APP_CONNECTION_STATE_TTL_MS =
  15 * 60 * 1000;

export interface GithubAppConnectionStateMaterial {
  state: string;
  stateHash: string;
  expiresAt: Date;
}

export interface GithubAppPkcePair {
  verifier: string;
  challenge: string;
}

/**
 * Hashes the browser state before it is persisted.
 * The raw state is returned to the browser, never stored in PostgreSQL.
 */
export function hashGithubAppConnectionState(
  state: string
): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) {
    throw new TypeError("Invalid GitHub App connection state");
  }

  return createHash("sha256")
    .update(state, "utf8")
    .digest("hex");
}

/**
 * Creates a cryptographically random browser state.
 *
 * A 32-byte random value encoded as base64url produces 43 characters.
 */
export function createGithubAppConnectionStateMaterial(
  now: Date = new Date()
): GithubAppConnectionStateMaterial {
  if (Number.isNaN(now.getTime())) {
    throw new TypeError("Invalid connection-state creation time");
  }

  const state = randomBytes(32).toString("base64url");

  return {
    state,
    stateHash: hashGithubAppConnectionState(state),
    expiresAt: new Date(
      now.getTime() + GITHUB_APP_CONNECTION_STATE_TTL_MS
    )
  };
}

/**
 * Generates a PKCE verifier and its S256 challenge.
 *
 * The verifier is retained temporarily for the OAuth code exchange.
 * Only the challenge is sent in the OAuth authorization request.
 */
export function createGithubAppPkcePair(): GithubAppPkcePair {
  const verifier = randomBytes(32).toString("base64url");

  const challenge = createHash("sha256")
    .update(verifier, "utf8")
    .digest("base64url");

  return {
    verifier,
    challenge
  };
}