import { generateKeyPairSync, createVerify } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  GithubAppInstallationClient,
  GithubAppInstallationClientError
} from "../src/github/github-app-installation-client.js";

// -----------------------------------------------------------------------------
// Test configuration
// -----------------------------------------------------------------------------

const clientId = "Iv1.commitopsy-test";

const fixedNow = Date.parse("2026-12-21T04:00:00.000Z");

const { privateKey, publicKey } = generateKeyPairSync(
  "rsa",
  {
    modulusLength: 2048
  }
);

const privateKeyPem = privateKey
  .export({
    type: "pkcs8",
    format: "pem"
  })
  .toString();

const config = {
  clientId,
  privateKey: privateKeyPem
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function jsonResponse(
  payload: unknown,
  status = 200
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json"
    }
  });
}

function installationTokenResponse(
  expiresAt = new Date(
    fixedNow + 60 * 60 * 1000
  ).toISOString()
) {
  return {
    token: "temporary-installation-access-token",
    expires_at: expiresAt
  };
}

function repository(id: number) {
  return {
    id,

    name: `repository-${id}`,

    full_name: `commitopsy/repository-${id}`,

    owner: {
      id: 1000 + id,
      login: "commitopsy"
    },

    private: true,

    html_url:
      `https://github.com/commitopsy/repository-${id}`,

    default_branch: "main",

    archived: false,

    disabled: false,

    visibility: "private",

    created_at: "2026-12-20T12:00:00Z",

    updated_at: "2026-12-21T08:00:00Z"
  };
}

function createClient(
  fetchImpl: typeof fetch
): GithubAppInstallationClient {
  return new GithubAppInstallationClient(
    config,
    fetchImpl,
    () => fixedNow
  );
}

// -----------------------------------------------------------------------------
// Tests
// -----------------------------------------------------------------------------

describe("GitHub App installation client", () => {
  describe("installation state", () => {
    const installation = {
      id: 12345,
      repository_selection: "selected",
      suspended_at: null
    };

    it.each([
      [
        installation,
        200,
        { status: "active", repositorySelection: "selected" }
      ],
      [
        {
          ...installation,
          suspended_at: "2026-12-20T12:00:00Z"
        },
        200,
        {
          status: "suspended",
          suspendedAt: new Date("2026-12-20T12:00:00Z"),
          repositorySelection: "selected"
        }
      ],
      [{ message: "Not Found" }, 404, { status: "removed" }]
    ])("reads the state GitHub reports (%#)", async (body, status, expected) => {
      const client = createClient(async (input) => {
        expect(String(input)).toBe(
          "https://api.github.com/app/installations/12345"
        );
        return jsonResponse(body, status);
      });

      expect(await client.getInstallationState("12345")).toEqual(expected);
    });

    // A failure must never be mistaken for a removed installation.
    it.each([
      [{ message: "Bad credentials" }, 401],
      [{ message: "Forbidden" }, 403],
      [{ message: "Server error" }, 500],
      [{ ...installation, id: 999 }, 200],
      [{ id: 12345 }, 200]
    ])("fails on any other answer (%#)", async (body, status) => {
      const client = createClient(async () => jsonResponse(body, status));

      await expect(
        client.getInstallationState("12345")
      ).rejects.toBeInstanceOf(GithubAppInstallationClientError);
    });
  });

  // ---------------------------------------------------------------------------
  // JWT signing and installation token
  // ---------------------------------------------------------------------------

  it("creates a valid RS256 App JWT and exchanges it for an installation token", async () => {
    const requests: Array<{
      url: string;
      init?: RequestInit;
    }> = [];

    const fetchImpl: typeof fetch = async (
      input,
      init
    ) => {
      const url = String(input);

      requests.push({
        url,
        init
      });

      if (
        url ===
        "https://api.github.com/app/installations/12345/access_tokens"
      ) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      if (
        url.startsWith(
          "https://api.github.com/installation/repositories?"
        )
      ) {
        return jsonResponse({
          total_count: 0,
          repositories: []
        });
      }

      return jsonResponse(
        { message: "Unexpected endpoint" },
        404
      );
    };

    const client = createClient(fetchImpl);

    const repositories =
      await client.listInstallationRepositories(
        "12345"
      );

    expect(repositories).toEqual([]);
    expect(requests).toHaveLength(2);

    // -----------------------------------------------------------------------
    // Verify the installation token request.
    // -----------------------------------------------------------------------

    const tokenRequest = requests[0];

    expect(tokenRequest?.url).toBe(
      "https://api.github.com/app/installations/12345/access_tokens"
    );

    expect(tokenRequest?.init?.method).toBe("POST");

    expect(tokenRequest?.init?.redirect).toBe("error");

    const tokenHeaders = new Headers(
      tokenRequest?.init?.headers
    );

    expect(
      tokenHeaders.get("X-GitHub-Api-Version")
    ).toBe("2026-03-10");

    expect(
      tokenHeaders.get("User-Agent")
    ).toBe("Commitopsy");

    const authorization =
      tokenHeaders.get("Authorization");

    expect(authorization).toMatch(/^Bearer /);

    const jwt = authorization!.slice("Bearer ".length);

    // -----------------------------------------------------------------------
    // Verify the JWT structure.
    // -----------------------------------------------------------------------

    const segments = jwt.split(".");

    expect(segments).toHaveLength(3);

    const encodedHeader = segments[0]!;
    const encodedPayload = segments[1]!;
    const encodedSignature = segments[2]!;

    const header = JSON.parse(
      Buffer.from(
        encodedHeader,
        "base64url"
      ).toString("utf8")
    ) as {
      alg: string;
      typ: string;
    };

    const payload = JSON.parse(
      Buffer.from(
        encodedPayload,
        "base64url"
      ).toString("utf8")
    ) as {
      iat: number;
      exp: number;
      iss: string;
    };

    expect(header).toEqual({
      alg: "RS256",
      typ: "JWT"
    });

    expect(payload).toEqual({
      iat: Math.floor(fixedNow / 1000) - 60,
      exp: Math.floor(fixedNow / 1000) + 540,
      iss: clientId
    });

    expect(
      payload.exp - payload.iat
    ).toBe(600);

    // -----------------------------------------------------------------------
    // Verify the cryptographic signature using the public key.
    // -----------------------------------------------------------------------

    const unsignedToken =
      `${encodedHeader}.${encodedPayload}`;

    const verifier = createVerify("RSA-SHA256");

    verifier.update(unsignedToken);
    verifier.end();

    const signatureIsValid = verifier.verify(
      publicKey,
      Buffer.from(
        encodedSignature,
        "base64url"
      )
    );

    expect(signatureIsValid).toBe(true);

    // -----------------------------------------------------------------------
    // Verify installation token is used for repository access.
    // -----------------------------------------------------------------------

    const repositoryRequest = requests[1];

    expect(
      repositoryRequest?.url
    ).toContain("/installation/repositories");

    const repositoryHeaders = new Headers(
      repositoryRequest?.init?.headers
    );

    expect(
      repositoryHeaders.get("Authorization")
    ).toBe(
      "Bearer temporary-installation-access-token"
    );
  });

  it("rejects invalid installation IDs without making a GitHub request", async () => {
    let requestCount = 0;

    const fetchImpl: typeof fetch = async () => {
      requestCount += 1;

      return jsonResponse({});
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories("0")
    ).rejects.toMatchObject({
      code: "github_app_configuration_invalid"
    });

    await expect(
      client.listInstallationRepositories("not-an-id")
    ).rejects.toMatchObject({
      code: "github_app_configuration_invalid"
    });

    expect(requestCount).toBe(0);
  });

  it("rejects an invalid RSA private key during initialization", () => {
    expect(
      () =>
        new GithubAppInstallationClient(
          {
            clientId,
            privateKey: "invalid-private-key"
          }
        )
    ).toThrow(
      GithubAppInstallationClientError
    );
  });

  // ---------------------------------------------------------------------------
  // Installation access token validation
  // ---------------------------------------------------------------------------

  it("rejects an expired installation access token", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse(
        installationTokenResponse(
          "2020-01-01T00:00:00.000Z"
        )
      );

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories("12345")
    ).rejects.toMatchObject({
      code: "installation_token_response_invalid"
    });
  });

  it("rejects malformed installation token responses", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        access_token: "wrong-field",
        expires_at: "invalid"
      });

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories("12345")
    ).rejects.toMatchObject({
      code: "installation_token_response_invalid"
    });
  });

  it("does not expose GitHub installation token request details", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        message: "sensitive GitHub provider diagnostics",
        token: "secret-token"
      }, 401);

    const client = createClient(fetchImpl);

    try {
      await client.listInstallationRepositories(
        "12345"
      );

      throw new Error(
        "Expected installation token request to fail"
      );
    } catch (error) {
      expect(error).toBeInstanceOf(
        GithubAppInstallationClientError
      );

      expect(error).toMatchObject({
        code: "installation_token_request_failed"
      });

      expect(String(error)).not.toContain(
        "sensitive GitHub provider diagnostics"
      );

      expect(String(error)).not.toContain(
        "secret-token"
      );
    }
  });

  // ---------------------------------------------------------------------------
  // Repository synchronization and pagination
  // ---------------------------------------------------------------------------

  it("retrieves and normalizes all repositories across multiple pages", async () => {
    const firstPage = Array.from(
      { length: 100 },
      (_, index) => repository(index + 1)
    );

    const secondPage = [
      repository(101)
    ];

    const requestedPages: number[] = [];

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = new URL(String(input));

      if (url.pathname.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      const page = Number(
        url.searchParams.get("page")
      );

      requestedPages.push(page);

      if (page === 1) {
        return jsonResponse({
          total_count: 101,
          repositories: firstPage
        });
      }

      if (page === 2) {
        return jsonResponse({
          total_count: 101,
          repositories: secondPage
        });
      }

      return jsonResponse({
        total_count: 101,
        repositories: []
      });
    };

    const client = createClient(fetchImpl);

    const repositories =
      await client.listInstallationRepositories(
        "12345"
      );

    expect(requestedPages).toEqual([1, 2]);

    expect(repositories).toHaveLength(101);

    expect(repositories[0]).toEqual({
      id: "1",
      name: "repository-1",
      fullName: "commitopsy/repository-1",
      ownerId: "1001",
      ownerLogin: "commitopsy",
      visibility: "private",
      isPrivate: true,
      htmlUrl:
        "https://github.com/commitopsy/repository-1",
      defaultBranch: "main",
      archived: false,
      disabled: false,
      githubCreatedAt: "2026-12-20T12:00:00.000Z",
      githubUpdatedAt: "2026-12-21T08:00:00.000Z"
    });

    expect(repositories[100]?.id).toBe("101");

    expect(
      repositories[100]?.ownerId
    ).toBe("1101");
  });

  it("handles an installation with no accessible repositories", async () => {
    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = String(input);

      if (url.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      return jsonResponse({
        total_count: 0,
        repositories: []
      });
    };

    const client = createClient(fetchImpl);

    const result =
      await client.listInstallationRepositories(
        "12345"
      );

    expect(result).toEqual([]);
  });

  it("rejects inconsistent repository pagination totals", async () => {
    let page = 0;

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = new URL(String(input));

      if (url.pathname.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      page = Number(
        url.searchParams.get("page")
      );

      if (page === 1) {
        return jsonResponse({
          total_count: 101,
          repositories: Array.from(
            { length: 100 },
            (_, index) => repository(index + 1)
          )
        });
      }

      return jsonResponse({
        total_count: 102,
        repositories: [
          repository(101)
        ]
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "repository_pagination_incomplete"
    });
  });

  it("rejects an unexpectedly empty page before pagination completes", async () => {
    let repositoryPage = 0;

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = new URL(String(input));

      if (url.pathname.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      repositoryPage = Number(
        url.searchParams.get("page")
      );

      if (repositoryPage === 1) {
        return jsonResponse({
          total_count: 101,
          repositories: Array.from(
            { length: 100 },
            (_, index) => repository(index + 1)
          )
        });
      }

      return jsonResponse({
        total_count: 101,
        repositories: []
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "repository_pagination_incomplete"
    });
  });

  it("rejects duplicate repository identities", async () => {
    const duplicate = repository(1);

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = String(input);

      if (url.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      return jsonResponse({
        total_count: 2,
        repositories: [
          duplicate,
          duplicate
        ]
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "github_api_response_invalid"
    });
  });

  it("rejects malformed repository records", async () => {
    const malformedRepository = {
      ...repository(1),
      id: "invalid-id"
    };

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      if (
        String(input).includes("/access_tokens")
      ) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      return jsonResponse({
        total_count: 1,
        repositories: [
          malformedRepository
        ]
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "github_api_response_invalid"
    });
  });

  it("rejects repository URLs outside github.com", async () => {
    const unsafeRepository = {
      ...repository(1),
      html_url: "https://attacker.example/repository"
    };

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      if (
        String(input).includes("/access_tokens")
      ) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      return jsonResponse({
        total_count: 1,
        repositories: [
          unsafeRepository
        ]
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "github_api_response_invalid"
    });
  });

  // ---------------------------------------------------------------------------
  // Failure handling and complete snapshots
  // ---------------------------------------------------------------------------

  it("rejects the entire repository snapshot when a later page fails", async () => {
    let repositoryPage = 0;

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      const url = new URL(String(input));

      if (url.pathname.includes("/access_tokens")) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      repositoryPage = Number(
        url.searchParams.get("page")
      );

      if (repositoryPage === 1) {
        return jsonResponse({
          total_count: 101,
          repositories: Array.from(
            { length: 100 },
            (_, index) => repository(index + 1)
          )
        });
      }

      return jsonResponse({
        message: "sensitive repository API response"
      }, 500);
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "github_api_request_failed"
    });
  });

  it("rejects malformed repository timestamps", async () => {
    const invalidRepository = {
      ...repository(1),
      created_at: "not-a-date"
    };

    const fetchImpl: typeof fetch = async (
      input
    ) => {
      if (
        String(input).includes("/access_tokens")
      ) {
        return jsonResponse(
          installationTokenResponse()
        );
      }

      return jsonResponse({
        total_count: 1,
        repositories: [
          invalidRepository
        ]
      });
    };

    const client = createClient(fetchImpl);

    await expect(
      client.listInstallationRepositories(
        "12345"
      )
    ).rejects.toMatchObject({
      code: "github_api_response_invalid"
    });
  });
});