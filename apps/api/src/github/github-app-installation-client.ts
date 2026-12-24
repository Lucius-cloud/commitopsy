
import {
  createPrivateKey,
  createSign,
  type KeyObject
} from "node:crypto";

import { z } from "zod";

// -----------------------------------------------------------------------------
// GitHub API contracts
// -----------------------------------------------------------------------------

const githubIdSchema = z.union([
  z.number()
    .int()
    .positive()
    .refine(Number.isSafeInteger),

  z.string().regex(/^[1-9]\d{0,29}$/)
]).transform(String);

const installationTokenResponseSchema = z.object({
  token: z.string().min(1),
  expires_at: z.string().min(1)
});

const installationSchema = z.object({
  id: githubIdSchema,

  repository_selection: z.enum(["all", "selected"]),

  suspended_at: z.string().min(1).nullable().optional()
}).passthrough();

const repositorySchema = z.object({
  id: githubIdSchema,

  name: z.string().trim().min(1).max(100),

  full_name: z.string().trim().min(1).max(255),

  owner: z.object({
    id: githubIdSchema,
    login: z.string().trim().min(1).max(255)
  }).passthrough(),

  private: z.boolean(),

  html_url: z.string().url(),

  default_branch: z.string().nullable().optional(),

  archived: z.boolean(),

  disabled: z.boolean(),

  visibility: z.enum([
    "public",
    "private",
    "internal"
  ]).nullable().optional(),

  created_at: z.string().min(1),

  updated_at: z.string().min(1)
}).passthrough();

const repositoriesResponseSchema = z.object({
  total_count: z.number().int().nonnegative(),
  repositories: z.array(repositorySchema)
});

const workflowSchema = z.object({
  id: githubIdSchema,

  name: z.string().trim().max(255).nullable().optional(),

  path: z.string().trim().min(1).max(500),

  state: z.string().trim().min(1).max(100),

  html_url: z.string().url()
}).passthrough();

const workflowsResponseSchema = z.object({
  total_count: z.number().int().nonnegative(),

  workflows: z.array(workflowSchema)
});

// -----------------------------------------------------------------------------
// Public contracts
// -----------------------------------------------------------------------------

export interface GithubAppInstallationClientConfig {
  clientId: string;
  privateKey: string;
}

export interface GithubAppRepository {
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

  githubCreatedAt: string;
  githubUpdatedAt: string;
}

/** An installation's current state, as GitHub reports it. */
export type GithubAppInstallationState =
  | {
      status: "active";
      repositorySelection?: "all" | "selected";
    }
  | {
      status: "suspended";
      suspendedAt: Date;
      repositorySelection?: "all" | "selected";
    }
  | { status: "removed" };

export interface GithubAppWorkflow {
  id: string;
  name: string | null;
  path: string;
  state: string;
  htmlUrl: string;
}

// -----------------------------------------------------------------------------
// Safe errors
// -----------------------------------------------------------------------------

export type GithubAppInstallationClientErrorCode =
  | "github_app_configuration_invalid"
  | "installation_token_request_failed"
  | "installation_token_response_invalid"
  | "github_api_request_failed"
  | "github_api_response_invalid"
  | "repository_pagination_incomplete"
  | "workflow_pagination_incomplete";

export class GithubAppInstallationClientError extends Error {
  constructor(
    public readonly code: GithubAppInstallationClientErrorCode,
    public readonly httpStatus?: number
  ) {
    super(code);
    this.name = "GithubAppInstallationClientError";
  }
}

// -----------------------------------------------------------------------------
// GitHub API limits
// -----------------------------------------------------------------------------

const GITHUB_API_BASE_URL = "https://api.github.com";

const GITHUB_API_VERSION = "2026-03-10";

const GITHUB_PAGE_SIZE = 100;

const MAX_REPOSITORY_PAGES = 100;

const MAX_REPOSITORIES =
  GITHUB_PAGE_SIZE * MAX_REPOSITORY_PAGES;

const MAX_WORKFLOWS =
  GITHUB_PAGE_SIZE * MAX_REPOSITORY_PAGES;

const REQUEST_TIMEOUT_MS = 10_000;

const JWT_LIFETIME_SECONDS = 600;

const JWT_CLOCK_DRIFT_SECONDS = 60;

// -----------------------------------------------------------------------------
// Validation helpers
// -----------------------------------------------------------------------------

function parseGithubTimestamp(value: string): string {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    throw new GithubAppInstallationClientError(
      "github_api_response_invalid"
    );
  }

  return parsed.toISOString();
}

function validateGithubHtmlUrl(value: string): string {
  const parsed = new URL(value);

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "github.com" ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    throw new GithubAppInstallationClientError(
      "github_api_response_invalid"
    );
  }

  return parsed.toString();
}

// -----------------------------------------------------------------------------
// GitHub App installation client
// -----------------------------------------------------------------------------

/**
 * Authenticates as the GitHub App installation.
 *
 * Responsibilities:
 * 1. Signs a short-lived App JWT using RS256.
 * 2. Exchanges the JWT for an installation access token.
 * 3. Retrieves every repository accessible to that installation.
 * 4. Retrieves GitHub Actions workflows for an accessible repository.
 * 5. Reports whether the installation is active, suspended or removed.
 *
 * Neither the App JWT nor the installation access token is persisted.
 */
export class GithubAppInstallationClient {
  private readonly clientId: string;

  private readonly privateKey: KeyObject;

  constructor(
    config: GithubAppInstallationClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now
  ) {
    const clientId = config.clientId.trim();

    if (!clientId) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    this.clientId = clientId;

    // Support both actual newline characters and escaped \n from .env.
    const normalizedPrivateKey =
      config.privateKey.replace(/\\n/g, "\n").trim();

    try {
      this.privateKey = createPrivateKey(
        normalizedPrivateKey
      );

      // GitHub App private keys use RSA.
      if (this.privateKey.asymmetricKeyType !== "rsa") {
        throw new Error("Unsupported private key type");
      }
    } catch {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Installation state
  // ---------------------------------------------------------------------------

  /**
   * Asks GitHub for the current state of an installation.
   *
   * Only GitHub's own 404 means that it was removed. Every other failure
   * leaves the state unknown and throws.
   */
  async getInstallationState(
    installationId: string
  ): Promise<GithubAppInstallationState> {
    if (!/^[1-9]\d{0,29}$/.test(installationId)) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    let payload: unknown;

    try {
      payload = await this.getApiJson(
        `/app/installations/${installationId}`,
        this.createAppJwt()
      );
    } catch (error) {
      if (
        error instanceof GithubAppInstallationClientError &&
        error.httpStatus === 404
      ) {
        return { status: "removed" };
      }

      throw error;
    }

    const parsed = installationSchema.safeParse(payload);

    if (!parsed.success || parsed.data.id !== installationId) {
      throw new GithubAppInstallationClientError(
        "github_api_response_invalid"
      );
    }

    const repositorySelection = parsed.data.repository_selection;

    return parsed.data.suspended_at
      ? {
          status: "suspended",
          suspendedAt: new Date(
            parseGithubTimestamp(parsed.data.suspended_at)
          ),
          repositorySelection
        }
      : { status: "active", repositorySelection };
  }

  // ---------------------------------------------------------------------------
  // Installation repository synchronization
  // ---------------------------------------------------------------------------

  /**
   * Retrieves the complete repository snapshot for an installation.
   *
   * The method does not return partial results. It fails closed when:
   * - GitHub returns malformed repository data.
   * - Pagination totals change between pages.
   * - A page is unexpectedly empty before completion.
   * - Duplicate repository IDs appear.
   * - The bounded pagination limit is exceeded.
   */
  async listInstallationRepositories(
    installationId: string
  ): Promise<GithubAppRepository[]> {
    if (!/^[1-9]\d{0,29}$/.test(installationId)) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    const jwt = this.createAppJwt();

    const accessToken =
      await this.createInstallationAccessToken(
        installationId,
        jwt
      );

    const repositories: GithubAppRepository[] = [];

    const seenRepositoryIds = new Set<string>();

    let expectedTotalCount: number | undefined;

    for (
      let pageNumber = 1;
      pageNumber <= MAX_REPOSITORY_PAGES;
      pageNumber += 1
    ) {
      const params = new URLSearchParams({
        per_page: String(GITHUB_PAGE_SIZE),
        page: String(pageNumber)
      });

      const payload = await this.getApiJson(
        `/installation/repositories?${params.toString()}`,
        accessToken
      );

      const parsed =
        repositoriesResponseSchema.safeParse(payload);

      if (!parsed.success) {
        throw new GithubAppInstallationClientError(
          "github_api_response_invalid"
        );
      }

      // The expected total must remain stable across pagination.
      if (expectedTotalCount === undefined) {
        expectedTotalCount = parsed.data.total_count;

        if (expectedTotalCount > MAX_REPOSITORIES) {
          throw new GithubAppInstallationClientError(
            "repository_pagination_incomplete"
          );
        }
      } else if (
        parsed.data.total_count !== expectedTotalCount
      ) {
        throw new GithubAppInstallationClientError(
          "repository_pagination_incomplete"
        );
      }

      for (const item of parsed.data.repositories) {
        if (seenRepositoryIds.has(item.id)) {
          throw new GithubAppInstallationClientError(
            "github_api_response_invalid"
          );
        }

        seenRepositoryIds.add(item.id);

        repositories.push(
          this.normalizeRepository(item)
        );
      }

      if (repositories.length > expectedTotalCount) {
        throw new GithubAppInstallationClientError(
          "github_api_response_invalid"
        );
      }

      // A complete and validated snapshot.
      if (repositories.length === expectedTotalCount) {
        return repositories;
      }

      // GitHub indicated that more repositories exist,
      // but returned no records for this page.
      if (parsed.data.repositories.length === 0) {
        throw new GithubAppInstallationClientError(
          "repository_pagination_incomplete"
        );
      }
    }

    throw new GithubAppInstallationClientError(
      "repository_pagination_incomplete"
    );
  }

  // ---------------------------------------------------------------------------
  // Repository workflow discovery
  // ---------------------------------------------------------------------------

  /**
   * Retrieves every GitHub Actions workflow for a repository accessible
   * to the supplied installation.
   *
   * The repository full name must come from the synchronized repository
   * catalogue. Arbitrary URLs and API paths are never accepted.
   *
   * The method does not return partial results. It fails closed when:
   * - The installation ID or repository identity is invalid.
   * - GitHub returns malformed workflow data.
   * - Pagination totals change between pages.
   * - A page is unexpectedly empty before completion.
   * - Duplicate workflow IDs appear.
   * - The bounded pagination limit is exceeded.
   */
  async listRepositoryWorkflows(
    installationId: string,
    repositoryFullName: string
  ): Promise<GithubAppWorkflow[]> {
    if (
      !/^[1-9]\d{0,29}$/.test(installationId) ||
      typeof repositoryFullName !== "string" ||
      repositoryFullName.length > 511
    ) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    const repositoryParts = repositoryFullName.split("/");

    if (
      repositoryParts.length !== 2 ||
      repositoryParts.some(
        (part) =>
          !/^[A-Za-z0-9_.-]{1,255}$/.test(part) ||
          part === "." ||
          part === ".."
      )
    ) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    const [owner, repository] = repositoryParts;

    const jwt = this.createAppJwt();

    const accessToken =
      await this.createInstallationAccessToken(
        installationId,
        jwt
      );

    const workflows: GithubAppWorkflow[] = [];

    const seenWorkflowIds = new Set<string>();

    let expectedTotalCount: number | undefined;

    for (
      let pageNumber = 1;
      pageNumber <= MAX_REPOSITORY_PAGES;
      pageNumber += 1
    ) {
      const params = new URLSearchParams({
        per_page: String(GITHUB_PAGE_SIZE),
        page: String(pageNumber)
      });

      const payload = await this.getApiJson(
        `/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repository!)}/actions/workflows?${params.toString()}`,
        accessToken
      );

      const parsed =
        workflowsResponseSchema.safeParse(payload);

      if (!parsed.success) {
        throw new GithubAppInstallationClientError(
          "github_api_response_invalid"
        );
      }

      // The expected total must remain stable across pagination.
      if (expectedTotalCount === undefined) {
        expectedTotalCount = parsed.data.total_count;

        if (expectedTotalCount > MAX_WORKFLOWS) {
          throw new GithubAppInstallationClientError(
            "workflow_pagination_incomplete"
          );
        }
      } else if (
        parsed.data.total_count !== expectedTotalCount
      ) {
        throw new GithubAppInstallationClientError(
          "workflow_pagination_incomplete"
        );
      }

      for (const item of parsed.data.workflows) {
        if (seenWorkflowIds.has(item.id)) {
          throw new GithubAppInstallationClientError(
            "github_api_response_invalid"
          );
        }

        const normalizedPath = item.path.trim();

        const pathSegments = normalizedPath.split("/");

        if (
          normalizedPath.startsWith("/") ||
          normalizedPath.includes("\\") ||
          pathSegments.some(
            (segment) =>
              segment.length === 0 ||
              segment === "." ||
              segment === ".."
          )
        ) {
          throw new GithubAppInstallationClientError(
            "github_api_response_invalid"
          );
        }

        seenWorkflowIds.add(item.id);

        workflows.push({
          id: item.id,

          name: item.name?.trim() || null,

          path: normalizedPath,

          state: item.state,

          htmlUrl: validateGithubHtmlUrl(
            item.html_url
          )
        });
      }

      if (workflows.length > expectedTotalCount) {
        throw new GithubAppInstallationClientError(
          "github_api_response_invalid"
        );
      }

      // A complete and validated workflow snapshot.
      if (workflows.length === expectedTotalCount) {
        return workflows;
      }

      // GitHub indicated that more workflows exist,
      // but returned no records for this page.
      if (parsed.data.workflows.length === 0) {
        throw new GithubAppInstallationClientError(
          "workflow_pagination_incomplete"
        );
      }
    }

    throw new GithubAppInstallationClientError(
      "workflow_pagination_incomplete"
    );
  }

  // ---------------------------------------------------------------------------
  // App JWT
  // ---------------------------------------------------------------------------

  /**
   * Creates an RS256 JWT.
   *
   * iat is intentionally 60 seconds in the past to allow for clock drift.
   * exp is 9 minutes in the future, keeping the complete JWT lifetime
   * within GitHub's 10-minute maximum.
   */
  private createAppJwt(): string {
    const nowSeconds = Math.floor(
      this.now() / 1000
    );

    if (
      !Number.isSafeInteger(nowSeconds) ||
      nowSeconds <= 0
    ) {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }

    const header = {
      alg: "RS256",
      typ: "JWT"
    };

    const payload = {
      iat: nowSeconds - JWT_CLOCK_DRIFT_SECONDS,

      exp:
        nowSeconds +
        JWT_LIFETIME_SECONDS -
        JWT_CLOCK_DRIFT_SECONDS,

      iss: this.clientId
    };

    const encodedHeader = Buffer
      .from(JSON.stringify(header))
      .toString("base64url");

    const encodedPayload = Buffer
      .from(JSON.stringify(payload))
      .toString("base64url");

    const unsignedToken =
      `${encodedHeader}.${encodedPayload}`;

    try {
      const signer = createSign("RSA-SHA256");

      signer.update(unsignedToken);
      signer.end();

      const signature = signer
        .sign(this.privateKey)
        .toString("base64url");

      return `${unsignedToken}.${signature}`;
    } catch {
      throw new GithubAppInstallationClientError(
        "github_app_configuration_invalid"
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Installation access token
  // ---------------------------------------------------------------------------

  private async createInstallationAccessToken(
    installationId: string,
    appJwt: string
  ): Promise<string> {
    let response: Response;

    try {
      response = await this.fetchImpl(
        `${GITHUB_API_BASE_URL}/app/installations/${installationId}/access_tokens`,
        {
          method: "POST",

          redirect: "error",

          headers: {
            Accept: "application/vnd.github+json",

            Authorization: `Bearer ${appJwt}`,

            "X-GitHub-Api-Version": GITHUB_API_VERSION,

            "User-Agent": "Commitopsy"
          },

          signal: AbortSignal.timeout(
            REQUEST_TIMEOUT_MS
          )
        }
      );
    } catch {
      throw new GithubAppInstallationClientError(
        "installation_token_request_failed"
      );
    }

    if (!response.ok) {
      throw new GithubAppInstallationClientError(
        "installation_token_request_failed"
      );
    }

    let payload: unknown;

    try {
      payload = await response.json();
    } catch {
      throw new GithubAppInstallationClientError(
        "installation_token_response_invalid"
      );
    }

    const parsed =
      installationTokenResponseSchema.safeParse(payload);

    if (!parsed.success) {
      throw new GithubAppInstallationClientError(
        "installation_token_response_invalid"
      );
    }

    const expiresAt = Date.parse(
      parsed.data.expires_at
    );

    if (
      Number.isNaN(expiresAt) ||
      expiresAt <= this.now()
    ) {
      throw new GithubAppInstallationClientError(
        "installation_token_response_invalid"
      );
    }

    // The token exists only in memory and is used immediately.
    return parsed.data.token;
  }

  // ---------------------------------------------------------------------------
  // Repository API request
  // ---------------------------------------------------------------------------

  private async getApiJson(
    path: string,
    accessToken: string
  ): Promise<unknown> {
    let response: Response;

    try {
      response = await this.fetchImpl(
        `${GITHUB_API_BASE_URL}${path}`,
        {
          method: "GET",

          redirect: "error",

          headers: {
            Accept: "application/vnd.github+json",

            Authorization: `Bearer ${accessToken}`,

            "X-GitHub-Api-Version": GITHUB_API_VERSION,

            "User-Agent": "Commitopsy"
          },

          signal: AbortSignal.timeout(
            REQUEST_TIMEOUT_MS
          )
        }
      );
    } catch {
      throw new GithubAppInstallationClientError(
        "github_api_request_failed"
      );
    }

    if (!response.ok) {
      throw new GithubAppInstallationClientError(
        "github_api_request_failed",
        response.status
      );
    }

    try {
      return await response.json();
    } catch {
      throw new GithubAppInstallationClientError(
        "github_api_response_invalid"
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Repository normalization
  // ---------------------------------------------------------------------------

  private normalizeRepository(
    item: z.infer<typeof repositorySchema>
  ): GithubAppRepository {
    const visibility =
      item.visibility ??
      (item.private ? "private" : "public");

    return {
      id: item.id,

      name: item.name,

      fullName: item.full_name,

      ownerId: item.owner.id,

      ownerLogin: item.owner.login,

      visibility,

      isPrivate: item.private,

      htmlUrl: validateGithubHtmlUrl(item.html_url),

      defaultBranch: item.default_branch ?? null,

      archived: item.archived,

      disabled: item.disabled,

      githubCreatedAt: parseGithubTimestamp(
        item.created_at
      ),

      githubUpdatedAt: parseGithubTimestamp(
        item.updated_at
      )
    };
  }
}