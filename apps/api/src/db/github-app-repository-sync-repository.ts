
import {
  and,
  asc,
  eq,
  isNull,
  lt,
  ne,
  sql
} from "drizzle-orm";

import type {
  NodePgDatabase
} from "drizzle-orm/node-postgres";

import * as schema from "./schema.js";

import {
  githubAppInstallations,
  githubAppRepositories
} from "./schema.js";

import type {
  GithubAppInstallationState,
  GithubAppRepository
} from "../github/github-app-installation-client.js";

// -----------------------------------------------------------------------------
// Limits
// -----------------------------------------------------------------------------

const MAX_SYNC_GENERATION = 2_147_483_647;

const MAX_REPOSITORIES = 10_000;

// Keep each INSERT comfortably below PostgreSQL's bind-parameter limit.
const UPSERT_BATCH_SIZE = 250;

// -----------------------------------------------------------------------------
// Repository contracts
// -----------------------------------------------------------------------------

export interface CompleteGithubAppRepositorySyncInput {
  installationRecordId: string;

  generation: number;

  // Must be the complete, validated result from the installation client.
  repositories: GithubAppRepository[];
}

export type BeginGithubAppRepositorySyncResult =
  | {
      status: "started";
      generation: number;
    }
  | {
      status: "installation_not_found";
    }
  | {
      status: "installation_not_active";
    }
  | {
      status: "generation_exhausted";
    };

export type CompleteGithubAppRepositorySyncResult =
  | {
      status: "applied";
      generation: number;
      repositoryCount: number;
    }
  | {
      status: "stale";
    }
  | {
      status: "installation_not_found";
    }
  | {
      status: "installation_not_active";
    };

export interface GithubAppRepositorySyncRepository {
  beginSync(
    installationRecordId: string
  ): Promise<BeginGithubAppRepositorySyncResult>;

  completeSync(
    input: CompleteGithubAppRepositorySyncInput
  ): Promise<CompleteGithubAppRepositorySyncResult>;

  findInstallationForWorkspace(
    workspaceId: string,
    githubInstallationId: string
  ): Promise<{
    id: string;
    installationId: string;
    status: "active" | "suspended" | "removed";
  } | null>;

  updateInstallationState(
    githubInstallationId: string,
    state: GithubAppInstallationState
  ): Promise<boolean>;

  listInstallationsForWorkspace(
    workspaceId: string
  ): Promise<Array<{
    id: string;
    installationId: string;
    accountLogin: string;
    accountType: string;
    repositorySelection: string;
    status: "active" | "suspended" | "removed";
    repositorySyncGeneration: number;
    repositoriesSyncedAt: Date | null;
  }>>;

  listRepositoriesForInstallation(
    workspaceId: string,
    githubInstallationId: string
  ): Promise<Array<typeof githubAppRepositories.$inferSelect>>;
}

// -----------------------------------------------------------------------------
// Validated repository data
// -----------------------------------------------------------------------------

interface ValidatedRepository {
  id: string;
  name: string;
  fullName: string;
  ownerId: string;
  ownerLogin: string;
  visibility: "public" | "private" | "internal";
  isPrivate: boolean;
  htmlUrl: string;
  defaultBranch: string | null;
  archived: boolean;
  disabled: boolean;
  githubCreatedAt: Date;
  githubUpdatedAt: Date;
}

function parseGithubTimestamp(value: string): Date {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(
      "Invalid GitHub repository timestamp"
    );
  }

  return parsed;
}

function validateRepository(
  repository: GithubAppRepository
): ValidatedRepository {
  if (
    !/^[1-9]\d{0,29}$/.test(repository.id) ||
    !/^[1-9]\d{0,29}$/.test(repository.ownerId)
  ) {
    throw new TypeError(
      "Invalid GitHub repository identity"
    );
  }

  if (
    repository.name.trim().length < 1 ||
    repository.name.length > 100 ||
    repository.fullName.trim().length < 1 ||
    repository.fullName.length > 255 ||
    repository.ownerLogin.trim().length < 1 ||
    repository.ownerLogin.length > 255
  ) {
    throw new TypeError(
      "Invalid GitHub repository metadata"
    );
  }

  if (
    !["public", "private", "internal"].includes(
      repository.visibility
    )
  ) {
    throw new TypeError(
      "Invalid GitHub repository visibility"
    );
  }

  if (
    typeof repository.isPrivate !== "boolean" ||
    typeof repository.archived !== "boolean" ||
    typeof repository.disabled !== "boolean"
  ) {
    throw new TypeError(
      "Invalid GitHub repository status"
    );
  }

  if (
    repository.defaultBranch !== null &&
    repository.defaultBranch.length > 255
  ) {
    throw new TypeError(
      "Invalid GitHub repository default branch"
    );
  }

  let htmlUrl: URL;

  try {
    htmlUrl = new URL(repository.htmlUrl);
  } catch {
    throw new TypeError(
      "Invalid GitHub repository URL"
    );
  }

  if (
    htmlUrl.protocol !== "https:" ||
    htmlUrl.hostname !== "github.com" ||
    htmlUrl.username.length > 0 ||
    htmlUrl.password.length > 0 ||
    htmlUrl.pathname === "/"
  ) {
    throw new TypeError(
      "Invalid GitHub repository URL"
    );
  }

  return {
    id: repository.id,
    name: repository.name,
    fullName: repository.fullName,
    ownerId: repository.ownerId,
    ownerLogin: repository.ownerLogin,
    visibility: repository.visibility,
    isPrivate: repository.isPrivate,
    htmlUrl: htmlUrl.toString(),
    defaultBranch: repository.defaultBranch,
    archived: repository.archived,
    disabled: repository.disabled,
    githubCreatedAt: parseGithubTimestamp(
      repository.githubCreatedAt
    ),
    githubUpdatedAt: parseGithubTimestamp(
      repository.githubUpdatedAt
    )
  };
}

function validateSnapshot(
  repositories: GithubAppRepository[]
): ValidatedRepository[] {
  if (
    !Array.isArray(repositories) ||
    repositories.length > MAX_REPOSITORIES
  ) {
    throw new TypeError(
      "Invalid GitHub repository snapshot"
    );
  }

  const seenIds = new Set<string>();

  return repositories.map((repository) => {
    const validated = validateRepository(repository);

    if (seenIds.has(validated.id)) {
      throw new TypeError(
        "Duplicate GitHub repository identity"
      );
    }

    seenIds.add(validated.id);

    return validated;
  });
}

// -----------------------------------------------------------------------------
// PostgreSQL implementation
// -----------------------------------------------------------------------------

export class DrizzleGithubAppRepositorySyncRepository
  implements GithubAppRepositorySyncRepository
{
  constructor(
    private readonly db: NodePgDatabase<typeof schema>
  ) {}

  // ---------------------------------------------------------------------------
  // Workspace-scoped installation lookup
  // ---------------------------------------------------------------------------

  /**
   * Resolves an installation only when it belongs to the supplied workspace.
   *
   * The caller never needs to supply an internal installation UUID.
   */
  async findInstallationForWorkspace(
    workspaceId: string,
    githubInstallationId: string
  ) {
    const rows = await this.db
      .select({
        id: githubAppInstallations.id,
        installationId: githubAppInstallations.installationId,
        status: githubAppInstallations.status
      })
      .from(githubAppInstallations)
      .where(
        and(
          eq(
            githubAppInstallations.workspaceId,
            workspaceId
          ),
          eq(
            githubAppInstallations.installationId,
            githubInstallationId
          )
        )
      )
      .limit(1);

    return rows[0] ?? null;
  }

  // ---------------------------------------------------------------------------
  // Workspace installation catalogue
  // ---------------------------------------------------------------------------

  /**
   * Lists GitHub App installations belonging to exactly one workspace.
   *
   * Removed installations remain visible as historical connection records.
   */
  async listInstallationsForWorkspace(
    workspaceId: string
  ) {
    return this.db
      .select({
        id: githubAppInstallations.id,
        installationId: githubAppInstallations.installationId,
        accountLogin: githubAppInstallations.accountLogin,
        accountType: githubAppInstallations.accountType,
        repositorySelection:
          githubAppInstallations.repositorySelection,
        status: githubAppInstallations.status,
        repositorySyncGeneration:
          githubAppInstallations.repositorySyncGeneration,
        repositoriesSyncedAt:
          githubAppInstallations.repositoriesSyncedAt
      })
      .from(githubAppInstallations)
      .where(
        eq(
          githubAppInstallations.workspaceId,
          workspaceId
        )
      )
      .orderBy(
        asc(githubAppInstallations.createdAt)
      );
  }

  // ---------------------------------------------------------------------------
  // Workspace-scoped repository listing
  // ---------------------------------------------------------------------------

  /**
   * Returns currently accessible repositories only.
   *
   * Ownership is enforced through the installation-to-workspace join.
   * A repository belonging to another workspace cannot be returned by
   * supplying its GitHub installation ID.
   *
   * Historical removed repository rows remain in PostgreSQL.
   */
  async listRepositoriesForInstallation(
    workspaceId: string,
    githubInstallationId: string
  ): Promise<Array<typeof githubAppRepositories.$inferSelect>> {
    return this.db
      .select({
        id: githubAppRepositories.id,
        installationRecordId:
          githubAppRepositories.installationRecordId,
        repositoryId: githubAppRepositories.repositoryId,
        name: githubAppRepositories.name,
        fullName: githubAppRepositories.fullName,
        ownerId: githubAppRepositories.ownerId,
        ownerLogin: githubAppRepositories.ownerLogin,
        visibility: githubAppRepositories.visibility,
        isPrivate: githubAppRepositories.isPrivate,
        htmlUrl: githubAppRepositories.htmlUrl,
        defaultBranch: githubAppRepositories.defaultBranch,
        archived: githubAppRepositories.archived,
        disabled: githubAppRepositories.disabled,
        githubCreatedAt: githubAppRepositories.githubCreatedAt,
        githubUpdatedAt: githubAppRepositories.githubUpdatedAt,
        lastSeenSyncGeneration:
          githubAppRepositories.lastSeenSyncGeneration,
        removedAt: githubAppRepositories.removedAt,
        createdAt: githubAppRepositories.createdAt,
        updatedAt: githubAppRepositories.updatedAt
      })
      .from(githubAppRepositories)
      .innerJoin(
        githubAppInstallations,
        eq(
          githubAppRepositories.installationRecordId,
          githubAppInstallations.id
        )
      )
      .where(
        and(
          eq(
            githubAppInstallations.workspaceId,
            workspaceId
          ),
          eq(
            githubAppInstallations.installationId,
            githubInstallationId
          ),
          isNull(
            githubAppRepositories.removedAt
          )
        )
      )
      .orderBy(
        asc(githubAppRepositories.fullName)
      );
  }

  // ---------------------------------------------------------------------------
  // Installation state
  // ---------------------------------------------------------------------------

  /**
   * Records an installation state reported by GitHub.
   *
   * Removal is final, as GitHub never reuses an installation ID. A removed
   * record keeps its evidence and frees its account to be connected again.
   *
   * Returns false when no current installation has this ID.
   */
  async updateInstallationState(
    githubInstallationId: string,
    state: GithubAppInstallationState
  ): Promise<boolean> {
    const now = new Date();

    const updated = await this.db
      .update(githubAppInstallations)
      .set({
        status: state.status,
        updatedAt: now,
        ...(state.status === "removed"
          ? { removedAt: now }
          : {
              suspendedAt:
                state.status === "suspended"
                  ? state.suspendedAt
                  : null,
              ...(state.repositorySelection
                ? {
                    repositorySelection:
                      state.repositorySelection
                  }
                : {})
            })
      })
      .where(
        and(
          eq(
            githubAppInstallations.installationId,
            githubInstallationId
          ),
          ne(githubAppInstallations.status, "removed")
        )
      )
      .returning({ id: githubAppInstallations.id });

    return updated.length === 1;
  }

  // ---------------------------------------------------------------------------
  // Begin synchronization
  // ---------------------------------------------------------------------------

  /**
   * Issues the next synchronization generation.
   *
   * The installation row is locked so concurrent sync attempts
   * receive strictly increasing generations.
   *
   * Only active installations can start synchronization.
   *
   * Issuing a newer generation invalidates older in-flight attempts.
   * A failed attempt does not alter the existing repository snapshot.
   */
  async beginSync(
    installationRecordId: string
  ): Promise<BeginGithubAppRepositorySyncResult> {
    return this.db.transaction(async (tx) => {
      const installations = await tx
        .select({
          id: githubAppInstallations.id,
          status: githubAppInstallations.status,
          repositorySyncGeneration:
            githubAppInstallations.repositorySyncGeneration
        })
        .from(githubAppInstallations)
        .where(
          eq(
            githubAppInstallations.id,
            installationRecordId
          )
        )
        .for("update")
        .limit(1);

      const installation = installations[0];

      if (!installation) {
        return {
          status: "installation_not_found"
        };
      }

      if (installation.status !== "active") {
        return {
          status: "installation_not_active"
        };
      }

      if (
        installation.repositorySyncGeneration >=
        MAX_SYNC_GENERATION
      ) {
        return {
          status: "generation_exhausted"
        };
      }

      const generation =
        installation.repositorySyncGeneration + 1;

      const updated = await tx
        .update(githubAppInstallations)
        .set({
          repositorySyncGeneration: generation,
          updatedAt: new Date()
        })
        .where(
          and(
            eq(
              githubAppInstallations.id,
              installationRecordId
            ),
            eq(
              githubAppInstallations.status,
              "active"
            )
          )
        )
        .returning({
          id: githubAppInstallations.id
        });

      if (updated.length !== 1) {
        throw new Error(
          "Unable to issue GitHub repository sync generation"
        );
      }

      return {
        status: "started",
        generation
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Complete synchronization
  // ---------------------------------------------------------------------------

  /**
   * Atomically applies a complete, validated GitHub repository snapshot.
   *
   * Guarantees:
   *
   * 1. The installation must still exist and be active.
   * 2. The supplied generation must still be current.
   * 3. Repository upserts and removal reconciliation share one transaction.
   * 4. Missing repositories are marked removed only after a complete snapshot.
   * 5. Reappearing repositories are reactivated.
   * 6. Historical repository rows are never deleted.
   * 7. Last successful sync time changes only after successful reconciliation.
   *
   * A stale generation never changes repository data.
   */
  async completeSync(
    input: CompleteGithubAppRepositorySyncInput
  ): Promise<CompleteGithubAppRepositorySyncResult> {
    if (
      !Number.isSafeInteger(input.generation) ||
      input.generation < 1 ||
      input.generation > MAX_SYNC_GENERATION
    ) {
      throw new TypeError(
        "Invalid GitHub repository sync generation"
      );
    }

    // Validate the entire snapshot before opening the transaction.
    // Invalid or duplicate records must never trigger removal reconciliation.
    const repositories = validateSnapshot(
      input.repositories
    );

    const syncedAt = new Date();

    return this.db.transaction(async (tx) => {
      // -----------------------------------------------------------------------
      // 1. Lock and validate the installation.
      // -----------------------------------------------------------------------

      const installations = await tx
        .select({
          id: githubAppInstallations.id,
          status: githubAppInstallations.status,
          repositorySyncGeneration:
            githubAppInstallations.repositorySyncGeneration
        })
        .from(githubAppInstallations)
        .where(
          eq(
            githubAppInstallations.id,
            input.installationRecordId
          )
        )
        .for("update")
        .limit(1);

      const installation = installations[0];

      if (!installation) {
        return {
          status: "installation_not_found"
        };
      }

      if (installation.status !== "active") {
        return {
          status: "installation_not_active"
        };
      }

      // A newer attempt has already started.
      // Never allow this older response to overwrite newer state.
      if (
        installation.repositorySyncGeneration !==
        input.generation
      ) {
        return {
          status: "stale"
        };
      }

      // -----------------------------------------------------------------------
      // 2. Upsert every repository in bounded batches.
      // -----------------------------------------------------------------------

      for (
        let offset = 0;
        offset < repositories.length;
        offset += UPSERT_BATCH_SIZE
      ) {
        const batch = repositories.slice(
          offset,
          offset + UPSERT_BATCH_SIZE
        );

        const values = batch.map((repository) => ({
          installationRecordId:
            input.installationRecordId,

          repositoryId: repository.id,

          name: repository.name,

          fullName: repository.fullName,

          ownerId: repository.ownerId,

          ownerLogin: repository.ownerLogin,

          visibility: repository.visibility,

          isPrivate: repository.isPrivate,

          htmlUrl: repository.htmlUrl,

          defaultBranch: repository.defaultBranch,

          archived: repository.archived,

          disabled: repository.disabled,

          githubCreatedAt: repository.githubCreatedAt,

          githubUpdatedAt: repository.githubUpdatedAt,

          lastSeenSyncGeneration: input.generation,

          removedAt: null,

          updatedAt: syncedAt
        }));

        await tx
          .insert(githubAppRepositories)
          .values(values)
          .onConflictDoUpdate({
            target: [
              githubAppRepositories.installationRecordId,
              githubAppRepositories.repositoryId
            ],

            set: {
              name: sql`excluded.name`,
              fullName: sql`excluded.full_name`,
              ownerId: sql`excluded.owner_id`,
              ownerLogin: sql`excluded.owner_login`,
              visibility: sql`excluded.visibility`,
              isPrivate: sql`excluded.is_private`,
              htmlUrl: sql`excluded.html_url`,
              defaultBranch: sql`excluded.default_branch`,
              archived: sql`excluded.archived`,
              disabled: sql`excluded.disabled`,
              githubCreatedAt: sql`excluded.github_created_at`,
              githubUpdatedAt: sql`excluded.github_updated_at`,

              lastSeenSyncGeneration: input.generation,

              // A repository that becomes accessible again is reactivated.
              removedAt: null,

              updatedAt: syncedAt
            }
          });
      }

      // -----------------------------------------------------------------------
      // 3. Mark repositories absent from this complete snapshot as removed.
      //
      // This occurs only after every snapshot record has been upserted.
      // Both operations are part of the same transaction.
      //
      // For a valid empty snapshot, every previously active repository
      // becomes removed.
      // -----------------------------------------------------------------------

      await tx
        .update(githubAppRepositories)
        .set({
          removedAt: syncedAt,
          updatedAt: syncedAt
        })
        .where(
          and(
            eq(
              githubAppRepositories.installationRecordId,
              input.installationRecordId
            ),
            lt(
              githubAppRepositories.lastSeenSyncGeneration,
              input.generation
            ),
            isNull(
              githubAppRepositories.removedAt
            )
          )
        );

      // -----------------------------------------------------------------------
      // 4. Record the successful synchronization.
      // -----------------------------------------------------------------------

      const updatedInstallation = await tx
        .update(githubAppInstallations)
        .set({
          repositoriesSyncedAt: syncedAt,
          updatedAt: syncedAt
        })
        .where(
          and(
            eq(
              githubAppInstallations.id,
              input.installationRecordId
            ),
            eq(
              githubAppInstallations.status,
              "active"
            ),
            eq(
              githubAppInstallations.repositorySyncGeneration,
              input.generation
            )
          )
        )
        .returning({
          id: githubAppInstallations.id
        });

      if (updatedInstallation.length !== 1) {
        throw new Error(
          "GitHub repository synchronization state changed unexpectedly"
        );
      }

      return {
        status: "applied",
        generation: input.generation,
        repositoryCount: repositories.length
      };
    });
  }
}
