
import {
  and,
  eq,
  inArray,
  ne
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  account,
  githubAppInstallations,
  workspaceMembers
} from "./schema.js";

import type {
  GithubAppInstallation
} from "../github/github-app-client.js";

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface SaveVerifiedGithubInstallationInput {
  workspaceId: string;

  // Authenticated Commitopsy user initiating the connection.
  userId: string;

  // Stable GitHub user ID returned by the GitHub App OAuth token.
  authorizedGithubUserId: string;

  // Installation returned by GitHub's user installations API.
  installation: GithubAppInstallation;
}

export type SaveVerifiedGithubInstallationResult =
  | { status: "created" }
  | { status: "already_linked" }
  | { status: "workspace_permission_changed" }
  | { status: "github_identity_mismatch" }
  | { status: "installation_owned_by_another_workspace" }
  | { status: "github_account_already_linked" }
  | { status: "installation_identity_conflict" }
  | { status: "installation_removed" };

export interface GithubAppInstallationRepository {
  saveVerifiedInstallation(
    input: SaveVerifiedGithubInstallationInput
  ): Promise<SaveVerifiedGithubInstallationResult>;
}

// -----------------------------------------------------------------------------
// Validation helpers
// -----------------------------------------------------------------------------

function parseGithubTimestamp(value: string): Date {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(
      "Invalid GitHub installation timestamp"
    );
  }

  return parsed;
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

export class DrizzleGithubAppInstallationRepository
  implements GithubAppInstallationRepository
{
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  /**
   * Persists an installation only after rechecking:
   *
   * 1. The initiating user remains an owner or admin of the workspace.
   * 2. The authenticated GitHub user ID matches that user's
   *    existing Better Auth GitHub account.
   * 3. The installation is not already owned by another workspace.
   * 4. The GitHub account does not have another active installation.
   *
   * All checks and the insertion run within one PostgreSQL transaction.
   *
   * Authorization rows are locked while the transaction runs.
   * Database unique indexes remain the final concurrency boundary.
   */
  async saveVerifiedInstallation(
    input: SaveVerifiedGithubInstallationInput
  ): Promise<SaveVerifiedGithubInstallationResult> {
    const installation = input.installation;

    const githubCreatedAt = parseGithubTimestamp(
      installation.createdAt
    );

    const suspendedAt = installation.suspendedAt
      ? parseGithubTimestamp(installation.suspendedAt)
      : null;

    const status = suspendedAt ? "suspended" : "active";

    return this.db.transaction(async (tx) => {
      // -----------------------------------------------------------------------
      // 1. Revalidate and lock workspace authorization.
      //
      // A concurrent membership deletion or role change must wait until
      // this installation transaction completes.
      // -----------------------------------------------------------------------

      const memberships = await tx
        .select({
          role: workspaceMembers.role
        })
        .from(workspaceMembers)
        .where(
          and(
            eq(
              workspaceMembers.workspaceId,
              input.workspaceId
            ),
            eq(
              workspaceMembers.userId,
              input.userId
            ),
            inArray(
              workspaceMembers.role,
              ["owner", "admin"]
            )
          )
        )
        .for("update")
        .limit(1);

      if (memberships.length !== 1) {
        return {
          status: "workspace_permission_changed"
        };
      }

      // -----------------------------------------------------------------------
      // 2. Verify and lock the Better Auth GitHub identity.
      //
      // A concurrent account unlink or identity change must wait until
      // this installation transaction completes.
      // -----------------------------------------------------------------------

      const githubAccounts = await tx
        .select({
          id: account.id
        })
        .from(account)
        .where(
          and(
            eq(account.userId, input.userId),
            eq(account.providerId, "github"),
            eq(
              account.accountId,
              input.authorizedGithubUserId
            )
          )
        )
        .for("update")
        .limit(1);

      if (githubAccounts.length !== 1) {
        return {
          status: "github_identity_mismatch"
        };
      }

      // -----------------------------------------------------------------------
      // 3. Check whether this installation already exists.
      // -----------------------------------------------------------------------

      const existingInstallations = await tx
        .select()
        .from(githubAppInstallations)
        .where(
          eq(
            githubAppInstallations.installationId,
            installation.id
          )
        )
        .for("update")
        .limit(1);

      const existing = existingInstallations[0];

      if (existing) {
        if (existing.workspaceId !== input.workspaceId) {
          return {
            status: "installation_owned_by_another_workspace"
          };
        }

        // A removed installation remains historical evidence.
        // Never silently reactivate it through a browser callback.
        if (existing.status === "removed") {
          return {
            status: "installation_removed"
          };
        }

        // Installation ID and GitHub account identity must remain consistent.
        if (
          existing.accountId !== installation.account.id ||
          existing.accountType !== installation.account.type
        ) {
          return {
            status: "installation_identity_conflict"
          };
        }

        return {
          status: "already_linked"
        };
      }

      // -----------------------------------------------------------------------
      // 4. Ensure this GitHub account does not already have another
      //    active or suspended installation.
      // -----------------------------------------------------------------------

      const existingAccountInstallations = await tx
        .select({
          id: githubAppInstallations.id,
          installationId: githubAppInstallations.installationId,
          workspaceId: githubAppInstallations.workspaceId
        })
        .from(githubAppInstallations)
        .where(
          and(
            eq(
              githubAppInstallations.accountId,
              installation.account.id
            ),
            inArray(
              githubAppInstallations.status,
              ["active", "suspended"]
            )
          )
        )
        .limit(1);

      if (existingAccountInstallations.length > 0) {
        return {
          status: "github_account_already_linked"
        };
      }

      // -----------------------------------------------------------------------
      // 5. Insert the verified installation.
      //
      // Targetless conflict handling covers both:
      // - Globally unique installation ID.
      // - Partial unique active/suspended account ID.
      //
      // A concurrent transaction may win either constraint.
      // The conflict resolution below determines why insertion failed.
      // -----------------------------------------------------------------------

      const inserted = await tx
        .insert(githubAppInstallations)
        .values({
          workspaceId: input.workspaceId,

          installationId: installation.id,

          accountId: installation.account.id,

          accountLogin: installation.account.login,

          accountType: installation.account.type,

          repositorySelection:
            installation.repositorySelection,

          permissions: installation.permissions,

          events: installation.events,

          status,

          linkedByUserId: input.userId,

          suspendedAt,

          removedAt: null,

          githubCreatedAt,

          updatedAt: new Date()
        })
        .onConflictDoNothing()
        .returning({
          id: githubAppInstallations.id
        });

      if (inserted.length === 1) {
        return {
          status: "created"
        };
      }

      // -----------------------------------------------------------------------
      // 6. Resolve a concurrent insertion conflict.
      //
      // Under PostgreSQL READ COMMITTED isolation, the following query
      // can see the transaction that won the conflicting unique index.
      // -----------------------------------------------------------------------

      const conflictingInstallation = await tx
        .select()
        .from(githubAppInstallations)
        .where(
          eq(
            githubAppInstallations.installationId,
            installation.id
          )
        )
        .for("update")
        .limit(1);

      const conflicting = conflictingInstallation[0];

      if (conflicting) {
        if (conflicting.workspaceId !== input.workspaceId) {
          return {
            status: "installation_owned_by_another_workspace"
          };
        }

        if (conflicting.status === "removed") {
          return {
            status: "installation_removed"
          };
        }

        if (
          conflicting.accountId !== installation.account.id ||
          conflicting.accountType !== installation.account.type
        ) {
          return {
            status: "installation_identity_conflict"
          };
        }

        return {
          status: "already_linked"
        };
      }

      // A different installation ID for this same GitHub account
      // won the partial unique index.
      const conflictingAccount = await tx
        .select({
          id: githubAppInstallations.id
        })
        .from(githubAppInstallations)
        .where(
          and(
            eq(
              githubAppInstallations.accountId,
              installation.account.id
            ),
            inArray(
              githubAppInstallations.status,
              ["active", "suspended"]
            ),
            ne(
              githubAppInstallations.installationId,
              installation.id
            )
          )
        )
        .limit(1);

      if (conflictingAccount.length > 0) {
        return {
          status: "github_account_already_linked"
        };
      }

      // A conflict without a matching installation/account record
      // indicates an unexpected database state. Fail closed.
      throw new Error(
        "Unable to resolve GitHub App installation ownership conflict"
      );
    });
  }
}
