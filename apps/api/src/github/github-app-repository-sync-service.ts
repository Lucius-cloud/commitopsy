
import {
  GithubAppInstallationClient,
  GithubAppInstallationClientError
} from "./github-app-installation-client.js";

import type {
  DrizzleGithubAppRepositorySyncRepository
} from "../db/github-app-repository-sync-repository.js";

// -----------------------------------------------------------------------------
// Service outcomes
// -----------------------------------------------------------------------------

export type GithubAppRepositorySyncOutcome =
  | {
      status: "synced";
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
    }
  | {
      status: "github_sync_failed";
    }
  | {
      status: "generation_exhausted";
    };

// -----------------------------------------------------------------------------
// Repository synchronization service
// -----------------------------------------------------------------------------

export class GithubAppRepositorySyncService {
  constructor(
    private readonly client: GithubAppInstallationClient,
    private readonly repository:
      DrizzleGithubAppRepositorySyncRepository
  ) {}

  /**
   * Synchronizes repositories for an installation owned by the given
   * workspace.
   *
   * The external GitHub installation ID is resolved against workspace
   * ownership before any synchronization attempt begins.
   *
   * Provider failures do not remove existing repository records.
   * A failed sync can safely be retried.
   */
  async synchronizeInstallation(
    workspaceId: string,
    githubInstallationId: string
  ): Promise<GithubAppRepositorySyncOutcome> {
    const installation =
      await this.repository.findInstallationForWorkspace(
        workspaceId,
        githubInstallationId
      );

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

    const started = await this.repository.beginSync(
      installation.id
    );

    if (started.status !== "started") {
      return started;
    }

    let repositories;

    try {
      repositories =
        await this.client.listInstallationRepositories(
          installation.installationId
        );
    } catch (error) {
      if (error instanceof GithubAppInstallationClientError) {
        return {
          status: "github_sync_failed"
        };
      }

      throw error;
    }

    const completed =
      await this.repository.completeSync({
        installationRecordId: installation.id,
        generation: started.generation,
        repositories
      });

    if (completed.status !== "applied") {
      return completed;
    }

    return {
      status: "synced",
      generation: completed.generation,
      repositoryCount: completed.repositoryCount
    };
  }

  /**
   * Returns the installation and repository catalogue for one workspace.
   *
   * Removed repository records remain in PostgreSQL for historical
   * integrity but are excluded from the currently accessible catalogue.
   *
   * Suspended installations retain their previously synchronized
   * repository snapshot for visibility, but cannot be synchronized.
   */
  async getWorkspaceCatalog(workspaceId: string) {
    const installations =
      await this.repository.listInstallationsForWorkspace(
        workspaceId
      );

    return Promise.all(
      installations.map(async (installation) => {
        const repositories =
          installation.status === "removed"
            ? []
            : await this.repository
                .listRepositoriesForInstallation(
                  workspaceId,
                  installation.installationId
                );

        return {
          installationId: installation.installationId,
          accountLogin: installation.accountLogin,
          accountType: installation.accountType,
          repositorySelection:
            installation.repositorySelection,
          status: installation.status,
          repositorySyncGeneration:
            installation.repositorySyncGeneration,
          repositoriesSyncedAt:
            installation.repositoriesSyncedAt,
          repositories
        };
      })
    );
  }
}
