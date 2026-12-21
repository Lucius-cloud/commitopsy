import {
  and,
  eq,
  isNotNull,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  githubAppConnectionStates
} from "./schema.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface NewGithubAppConnectionState {
  stateHash: string;
  workspaceId: string;
  userId: string;
  expiresAt: Date;
}

export interface AdvanceGithubAppConnectionStateInput {
  stateHash: string;
  userId: string;
  installationId: string;
  codeVerifier: string;
}

export interface ClaimedGithubAppConnectionState {
  id: string;
  workspaceId: string;
  userId: string;
  installationId: string;
  codeVerifier: string;
}

export interface GithubAppConnectionStateRepository {
  create(
    input: NewGithubAppConnectionState
  ): Promise<void>;

  advanceToOAuth(
    input: AdvanceGithubAppConnectionStateInput
  ): Promise<boolean>;

  claimForProcessing(
    stateHash: string,
    userId: string
  ): Promise<ClaimedGithubAppConnectionState | null>;

  deleteProcessingState(
    id: string
  ): Promise<boolean>;

  deleteExpiredStates(): Promise<number>;
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

export class DrizzleGithubAppConnectionStateRepository
  implements GithubAppConnectionStateRepository
{
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  async create(
    input: NewGithubAppConnectionState
  ): Promise<void> {
    await this.db
      .insert(githubAppConnectionStates)
      .values({
        stateHash: input.stateHash,
        workspaceId: input.workspaceId,
        userId: input.userId,
        stage: "installation",
        installationId: null,
        codeVerifier: null,
        expiresAt: input.expiresAt
      });
  }

  /**
   * Atomically transitions:
   *
   * installation -> oauth
   *
   * The transition is bound to the authenticated user that
   * originally created the state.
   *
   * A different user's session cannot advance this state.
   */
  async advanceToOAuth(
    input: AdvanceGithubAppConnectionStateInput
  ): Promise<boolean> {
    const updated = await this.db
      .update(githubAppConnectionStates)
      .set({
        stage: "oauth",
        installationId: input.installationId,
        codeVerifier: input.codeVerifier
      })
      .where(
        and(
          eq(
            githubAppConnectionStates.stateHash,
            input.stateHash
          ),
          eq(
            githubAppConnectionStates.userId,
            input.userId
          ),
          eq(
            githubAppConnectionStates.stage,
            "installation"
          ),
          sql`${githubAppConnectionStates.expiresAt} > clock_timestamp()`
        )
      )
      .returning({
        id: githubAppConnectionStates.id
      });

    return updated.length === 1;
  }

  /**
   * Atomically transitions:
   *
   * oauth -> processing
   *
   * The callback must originate from the same authenticated
   * Commitopsy user who initiated the connection.
   *
   * Exactly one request can claim an unexpired state.
   */
  async claimForProcessing(
    stateHash: string,
    userId: string
  ): Promise<ClaimedGithubAppConnectionState | null> {
    const claimed = await this.db
      .update(githubAppConnectionStates)
      .set({
        stage: "processing"
      })
      .where(
        and(
          eq(
            githubAppConnectionStates.stateHash,
            stateHash
          ),
          eq(
            githubAppConnectionStates.userId,
            userId
          ),
          eq(
            githubAppConnectionStates.stage,
            "oauth"
          ),
          sql`${githubAppConnectionStates.expiresAt} > clock_timestamp()`,
          isNotNull(githubAppConnectionStates.installationId),
          isNotNull(githubAppConnectionStates.codeVerifier)
        )
      )
      .returning({
        id: githubAppConnectionStates.id,
        workspaceId: githubAppConnectionStates.workspaceId,
        userId: githubAppConnectionStates.userId,
        installationId: githubAppConnectionStates.installationId,
        codeVerifier: githubAppConnectionStates.codeVerifier
      });

    const state = claimed[0];

    if (!state) {
      return null;
    }

    if (!state.installationId || !state.codeVerifier) {
      throw new Error(
        "Claimed GitHub App state is missing required OAuth data"
      );
    }

    return {
      id: state.id,
      workspaceId: state.workspaceId,
      userId: state.userId,
      installationId: state.installationId,
      codeVerifier: state.codeVerifier
    };
  }

  /**
   * Removes only a state already claimed for processing.
   * The OAuth callback should call this in a finally block.
   */
  async deleteProcessingState(
    id: string
  ): Promise<boolean> {
    const deleted = await this.db
      .delete(githubAppConnectionStates)
      .where(
        and(
          eq(githubAppConnectionStates.id, id),
          eq(
            githubAppConnectionStates.stage,
            "processing"
          )
        )
      )
      .returning({
        id: githubAppConnectionStates.id
      });

    return deleted.length === 1;
  }

  /**
   * Removes expired states, including abandoned processing states.
   */
  async deleteExpiredStates(): Promise<number> {
    const deleted = await this.db
      .delete(githubAppConnectionStates)
      .where(
        sql`${githubAppConnectionStates.expiresAt} <= clock_timestamp()`
      )
      .returning({
        id: githubAppConnectionStates.id
      });

    return deleted.length;
  }
}