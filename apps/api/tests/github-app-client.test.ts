
import { describe, expect, it } from "vitest";

import {
  GithubAppClient,
  GithubAppClientError
} from "../src/github/github-app-client.js";

const config = {
  clientId: "test-app-client-id",
  clientSecret: "test-app-client-secret",
  callbackUrl:
    "http://localhost:4000/api/github-app/oauth/callback"
};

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

function installation(id: number) {
  return {
    id,
    account: {
      id: id + 1000,
      login: `organization-${id}`,
      type: "Organization"
    },
    repository_selection: "selected",
    permissions: {
      contents: "read",
      metadata: "read"
    },
    events: ["deployment", "deployment_status"],
    created_at: "2026-12-20T12:00:00Z",
    suspended_at: null
  };
}

describe("GitHub App API client", () => {
  it("exchanges an authorization code using PKCE and the registered callback", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fetchImpl: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;

      return jsonResponse({
        access_token: "temporary-user-access-token",
        token_type: "bearer"
      });
    };

    const client = new GithubAppClient(config, fetchImpl);

    const token = await client.exchangeCodeForUserToken(
      "one-time-authorization-code",
      "a".repeat(43)
    );

    expect(token).toBe("temporary-user-access-token");
    expect(capturedUrl).toBe(
      "https://github.com/login/oauth/access_token"
    );

    expect(capturedInit?.method).toBe("POST");

    const body = JSON.parse(
      String(capturedInit?.body)
    );

    expect(body).toEqual({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code: "one-time-authorization-code",
      redirect_uri: config.callbackUrl,
      code_verifier: "a".repeat(43)
    });

    expect(capturedInit?.redirect).toBe("error");
  });

  it("rejects malformed PKCE verifiers without making a request", async () => {
    let requestCount = 0;

    const fetchImpl: typeof fetch = async () => {
      requestCount += 1;
      return jsonResponse({});
    };

    const client = new GithubAppClient(config, fetchImpl);

    await expect(
      client.exchangeCodeForUserToken(
        "authorization-code",
        "invalid"
      )
    ).rejects.toMatchObject({
      code: "oauth_exchange_failed"
    });

    expect(requestCount).toBe(0);
  });

  it("rejects unsuccessful OAuth token exchanges without exposing response bodies", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        error: "bad_verification_code",
        error_description: "sensitive provider response"
      }, 400);

    const client = new GithubAppClient(config, fetchImpl);

    try {
      await client.exchangeCodeForUserToken(
        "invalid-code",
        "a".repeat(43)
      );

      throw new Error("Expected token exchange to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(GithubAppClientError);
      expect(error).toMatchObject({
        code: "oauth_exchange_failed"
      });
      expect(String(error)).not.toContain(
        "sensitive provider response"
      );
    }
  });

  it("retrieves the authenticated GitHub user's stable ID", async () => {
    let capturedAuthorization = "";

    const fetchImpl: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedAuthorization = headers.get("authorization") ?? "";

      return jsonResponse({
        id: 123456789,
        login: "commitopsy-maintainer",
        type: "User"
      });
    };

    const client = new GithubAppClient(config, fetchImpl);

    const user = await client.getAuthenticatedUser(
      "temporary-user-token"
    );

    expect(user).toEqual({
      id: "123456789",
      login: "commitopsy-maintainer"
    });

    expect(capturedAuthorization).toBe(
      "Bearer temporary-user-token"
    );
  });

  it("retrieves all accessible installations across multiple pages", async () => {
    const firstPage = Array.from(
      { length: 100 },
      (_, index) => installation(index + 1)
    );

    const secondPage = [
      installation(101)
    ];

    const requestedPages: number[] = [];

    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page"));

      requestedPages.push(page);

      if (page === 1) {
        return jsonResponse({
          total_count: 101,
          installations: firstPage
        });
      }

      return jsonResponse({
        total_count: 101,
        installations: secondPage
      });
    };

    const client = new GithubAppClient(config, fetchImpl);

    const installations =
      await client.listAccessibleInstallations(
        "temporary-user-token"
      );

    expect(requestedPages).toEqual([1, 2]);
    expect(installations).toHaveLength(101);

    expect(installations[0]).toMatchObject({
      id: "1",
      account: {
        id: "1001",
        login: "organization-1",
        type: "Organization"
      },
      repositorySelection: "selected"
    });

    expect(installations[100]?.id).toBe("101");
  });

  it("rejects incomplete installation pagination", async () => {
    let page = 0;

    const fetchImpl: typeof fetch = async () => {
      page += 1;

      if (page === 1) {
        return jsonResponse({
          total_count: 101,
          installations: Array.from(
            { length: 100 },
            (_, index) => installation(index + 1)
          )
        });
      }

      return jsonResponse({
        total_count: 101,
        installations: []
      });
    };

    const client = new GithubAppClient(config, fetchImpl);

    await expect(
      client.listAccessibleInstallations(
        "temporary-user-token"
      )
    ).rejects.toMatchObject({
      code: "github_installation_pagination_incomplete"
    });
  });

  it("rejects malformed installation records", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        total_count: 1,
        installations: [
          {
            id: "not-a-valid-id",
            account: {},
            repository_selection: "unknown",
            permissions: {},
            events: [],
            created_at: "invalid"
          }
        ]
      });

    const client = new GithubAppClient(config, fetchImpl);

    await expect(
      client.listAccessibleInstallations(
        "temporary-user-token"
      )
    ).rejects.toMatchObject({
      code: "github_api_response_invalid"
    });
  });

  it("does not expose GitHub API error details", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        message: "private provider diagnostic"
      }, 403);

    const client = new GithubAppClient(config, fetchImpl);

    try {
      await client.getAuthenticatedUser(
        "temporary-user-token"
      );

      throw new Error("Expected GitHub API request to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(GithubAppClientError);
      expect(error).toMatchObject({
        code: "github_api_request_failed"
      });
      expect(String(error)).not.toContain(
        "private provider diagnostic"
      );
    }
  });
});
