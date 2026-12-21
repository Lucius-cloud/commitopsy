
import { z } from "zod";

// -----------------------------------------------------------------------------
// GitHub API contracts
// -----------------------------------------------------------------------------

const githubIdSchema = z.union([
  z.number()
    .int()
    .positive()
    .refine((value) => Number.isSafeInteger(value)),

  z.string().regex(/^[1-9]\d{0,29}$/)
]).transform((value) => String(value));

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1).optional()
});

const authenticatedUserSchema = z.object({
  id: githubIdSchema,
  login: z.string().trim().min(1).max(255)
}).passthrough();

const installationSchema = z.object({
  id: githubIdSchema,

  account: z.object({
    id: githubIdSchema,
    login: z.string().trim().min(1).max(255),
    type: z.enum(["User", "Organization"])
  }).passthrough(),

  repository_selection: z.enum(["all", "selected"]),

  permissions: z.record(z.string(), z.string()),

  events: z.array(z.string()),

  created_at: z.string().min(1),

  suspended_at: z.string().nullable().optional()
}).passthrough();

const installationsResponseSchema = z.object({
  total_count: z.number().int().nonnegative(),
  installations: z.array(installationSchema)
});

// -----------------------------------------------------------------------------
// Public contracts
// -----------------------------------------------------------------------------

export interface GithubAppClientConfig {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
}

export interface GithubAuthenticatedUser {
  id: string;
  login: string;
}

export interface GithubAppInstallation {
  id: string;

  account: {
    id: string;
    login: string;
    type: "User" | "Organization";
  };

  repositorySelection: "all" | "selected";

  permissions: Record<string, string>;

  events: string[];

  createdAt: string;

  suspendedAt: string | null;
}

export interface GithubAppUserTokenClient {
  exchangeCodeForUserToken(
    code: string,
    codeVerifier: string
  ): Promise<string>;

  getAuthenticatedUser(
    accessToken: string
  ): Promise<GithubAuthenticatedUser>;

  listAccessibleInstallations(
    accessToken: string
  ): Promise<GithubAppInstallation[]>;
}

// -----------------------------------------------------------------------------
// Safe errors
// -----------------------------------------------------------------------------

export type GithubAppClientErrorCode =
  | "oauth_exchange_failed"
  | "github_api_request_failed"
  | "github_api_response_invalid"
  | "github_installation_pagination_incomplete";

export class GithubAppClientError extends Error {
  constructor(
    public readonly code: GithubAppClientErrorCode
  ) {
    super(code);
    this.name = "GithubAppClientError";
  }
}

// -----------------------------------------------------------------------------
// GitHub endpoints and limits
// -----------------------------------------------------------------------------

const GITHUB_OAUTH_TOKEN_URL =
  "https://github.com/login/oauth/access_token";

const GITHUB_API_BASE_URL =
  "https://api.github.com";

const GITHUB_API_VERSION = "2026-03-10";

const GITHUB_PAGE_SIZE = 100;

const MAX_INSTALLATION_PAGES = 100;

const REQUEST_TIMEOUT_MS = 10_000;

// -----------------------------------------------------------------------------
// GitHub App API client
// -----------------------------------------------------------------------------

export class GithubAppClient
  implements GithubAppUserTokenClient
{
  constructor(
    private readonly config: GithubAppClientConfig,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  // ---------------------------------------------------------------------------
  // OAuth authorization-code exchange
  // ---------------------------------------------------------------------------

  /**
   * Exchanges a one-time authorization code for a temporary
   * GitHub App user access token.
   *
   * The token is intended only for immediate identity and
   * installation verification.
   *
   * Callers must not persist this token.
   */
  async exchangeCodeForUserToken(
    code: string,
    codeVerifier: string
  ): Promise<string> {
    if (
      typeof code !== "string" ||
      code.trim().length === 0 ||
      code.length > 4096
    ) {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    if (
      !/^[A-Za-z0-9_-]{43,128}$/.test(codeVerifier)
    ) {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    let response: Response;

    try {
      response = await this.fetchImpl(
        GITHUB_OAUTH_TOKEN_URL,
        {
          method: "POST",

          redirect: "error",

          headers: {
            Accept: "application/json",
            "Content-Type": "application/json"
          },

          body: JSON.stringify({
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            code,
            redirect_uri: this.config.callbackUrl,
            code_verifier: codeVerifier
          }),

          signal: AbortSignal.timeout(
            REQUEST_TIMEOUT_MS
          )
        }
      );
    } catch {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    if (!response.ok) {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    let payload: unknown;

    try {
      payload = await response.json();
    } catch {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    const parsed = tokenResponseSchema.safeParse(
      payload
    );

    if (!parsed.success) {
      throw new GithubAppClientError(
        "oauth_exchange_failed"
      );
    }

    return parsed.data.access_token;
  }

  // ---------------------------------------------------------------------------
  // Authenticated GitHub user
  // ---------------------------------------------------------------------------

  /**
   * Resolves the GitHub user associated with a temporary
   * GitHub App user access token.
   *
   * Authorization decisions must use the stable numeric
   * GitHub user ID, never the mutable login name.
   */
  async getAuthenticatedUser(
    accessToken: string
  ): Promise<GithubAuthenticatedUser> {
    const payload = await this.getApiJson(
      "/user",
      accessToken
    );

    const parsed = authenticatedUserSchema.safeParse(
      payload
    );

    if (!parsed.success) {
      throw new GithubAppClientError(
        "github_api_response_invalid"
      );
    }

    return {
      id: parsed.data.id,
      login: parsed.data.login
    };
  }

  // ---------------------------------------------------------------------------
  // Accessible GitHub App installations
  // ---------------------------------------------------------------------------

  /**
   * Retrieves every installation accessible to the
   * authenticated GitHub user.
   *
   * The first page alone is never sufficient for an
   * installation ownership decision.
   *
   * If pagination is incomplete, inconsistent, or exceeds
   * the bounded request limit, this method fails closed.
   */
  async listAccessibleInstallations(
    accessToken: string
  ): Promise<GithubAppInstallation[]> {
    const installations: GithubAppInstallation[] = [];

    const seenInstallationIds = new Set<string>();

    let expectedTotalCount: number | undefined;

    for (
      let pageNumber = 1;
      pageNumber <= MAX_INSTALLATION_PAGES;
      pageNumber += 1
    ) {
      const params = new URLSearchParams({
        per_page: String(GITHUB_PAGE_SIZE),
        page: String(pageNumber)
      });

      const payload = await this.getApiJson(
        `/user/installations?${params.toString()}`,
        accessToken
      );

      const parsed =
        installationsResponseSchema.safeParse(payload);

      if (!parsed.success) {
        throw new GithubAppClientError(
          "github_api_response_invalid"
        );
      }

      // Reject inconsistent pagination totals.
      if (expectedTotalCount === undefined) {
        expectedTotalCount = parsed.data.total_count;
      } else if (
        parsed.data.total_count !== expectedTotalCount
      ) {
        throw new GithubAppClientError(
          "github_installation_pagination_incomplete"
        );
      }

      for (const item of parsed.data.installations) {
        if (seenInstallationIds.has(item.id)) {
          throw new GithubAppClientError(
            "github_api_response_invalid"
          );
        }

        seenInstallationIds.add(item.id);

        installations.push({
          id: item.id,

          account: {
            id: item.account.id,
            login: item.account.login,
            type: item.account.type
          },

          repositorySelection:
            item.repository_selection,

          permissions: item.permissions,

          events: item.events,

          createdAt: item.created_at,

          suspendedAt: item.suspended_at ?? null
        });
      }

      // Reject a response containing more records than GitHub
      // reported in its total count.
      if (
        installations.length > expectedTotalCount
      ) {
        throw new GithubAppClientError(
          "github_api_response_invalid"
        );
      }

      // All installations have been retrieved.
      if (
        installations.length === expectedTotalCount
      ) {
        return installations;
      }

      // More records are expected, but GitHub returned
      // an empty page. Do not accept incomplete results.
      if (
        parsed.data.installations.length === 0
      ) {
        throw new GithubAppClientError(
          "github_installation_pagination_incomplete"
        );
      }
    }

    throw new GithubAppClientError(
      "github_installation_pagination_incomplete"
    );
  }

  // ---------------------------------------------------------------------------
  // Private GitHub REST API helper
  // ---------------------------------------------------------------------------

  private async getApiJson(
    path: string,
    accessToken: string
  ): Promise<unknown> {
    if (
      typeof accessToken !== "string" ||
      accessToken.trim().length === 0
    ) {
      throw new GithubAppClientError(
        "github_api_request_failed"
      );
    }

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
      throw new GithubAppClientError(
        "github_api_request_failed"
      );
    }

    if (!response.ok) {
      throw new GithubAppClientError(
        "github_api_request_failed"
      );
    }

    try {
      return await response.json();
    } catch {
      throw new GithubAppClientError(
        "github_api_response_invalid"
      );
    }
  }
}
