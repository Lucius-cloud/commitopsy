
import {
  GithubAppInstallationClient,
  GithubAppInstallationClientError
} from "./github-app-installation-client.js";

import type {
  GithubAppInstallationState,
  GithubAppWorkflow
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

export type GithubAppWorkflowDiscoveryOutcome =
  | {
      status: "workflows_discovered";
      workflows: GithubAppWorkflow[];
    }
  | {
      status: "installation_not_found";
    }
  | {
      status: "installation_not_active";
    }
  | {
      status: "repository_not_available";
    }
  | {
      status: "github_workflow_discovery_failed";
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
   * GitHub is asked for the installation's state first, because a missed
   * webhook would otherwise leave the recorded state wrong for good.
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

    if (installation.status === "removed") {
      return {
        status: "installation_not_active"
      };
    }

    let state: GithubAppInstallationState;

    try {
      state = await this.client.getInstallationState(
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

    await this.recordInstallationState(
      installation.installationId,
      state
    );

    if (state.status !== "active") {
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
   * Records an installation state that GitHub reported.
   *
   * The caller must have verified that it came from GitHub. Returns false
   * when no current installation has this ID.
   */
  async recordInstallationState(
    githubInstallationId: string,
    state: GithubAppInstallationState
  ): Promise<boolean> {
    return this.repository.updateInstallationState(
      githubInstallationId,
      state
    );
  }

  /**
   * Discovers GitHub Actions workflows for a repository belonging
   * to an active installation owned by the requested workspace.
   *
   * Security:
   * - Installation ownership is resolved through PostgreSQL.
   * - Repository availability is resolved through the synchronized
   *   workspace-scoped repository catalogue.
   * - The caller supplies a repository ID, never a GitHub API URL.
   * - Removed, archived and disabled repositories are rejected.
   * - GitHub provider errors are converted into a stable outcome.
   */
  async listRepositoryWorkflows(
    workspaceId: string,
    githubInstallationId: string,
    repositoryId: string
  ): Promise<GithubAppWorkflowDiscoveryOutcome> {
    if (
      typeof workspaceId !== "string" ||
      workspaceId.trim().length === 0 ||
      !/^[1-9]\d{0,29}$/.test(githubInstallationId) ||
      !/^[1-9]\d{0,29}$/.test(repositoryId)
    ) {
      throw new TypeError(
        "Invalid GitHub workflow discovery input"
      );
    }

    // -------------------------------------------------------------------------
    // 1. Resolve the installation through workspace ownership.
    // -------------------------------------------------------------------------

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

    // -------------------------------------------------------------------------
    // 2. Resolve the repository through the same workspace and installation.
    // -------------------------------------------------------------------------

    const repositories =
      await this.repository.listRepositoriesForInstallation(
        workspaceId,
        installation.installationId
      );

    const selectedRepository = repositories.find(
      (repository) =>
        repository.repositoryId === repositoryId
    );

    if (
      !selectedRepository ||
      selectedRepository.removedAt !== null ||
      selectedRepository.archived ||
      selectedRepository.disabled
    ) {
      return {
        status: "repository_not_available"
      };
    }

    // -------------------------------------------------------------------------
    // 3. Retrieve workflows using the verified installation.
    // -------------------------------------------------------------------------

    try {
      const workflows =
        await this.client.listRepositoryWorkflows(
          installation.installationId,
          selectedRepository.fullName
        );

      return {
        status: "workflows_discovered",
        workflows
      };
    } catch (error) {
      if (error instanceof GithubAppInstallationClientError) {
        return {
          status: "github_workflow_discovery_failed"
        };
      }

      throw error;
    }
  }

  /**
   * Returns the installation and repository catalogue for one workspace.
   *
   * Removed repository records remain in PostgreSQL for historical
   * integrity but are excluded from the currently accessible catalogue.
   *
   * Suspended installations retain their previously synchronized
   * repository snapshot for visibility, but cannot be synchronized
   * until GitHub reports them active again.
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
