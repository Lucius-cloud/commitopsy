import { generateKeyPairSync } from "node:crypto";

import {
  describe,
  expect,
  it
} from "vitest";

import {
  GithubAppInstallationClient,
  GithubAppInstallationClientError
} from "../src/github/github-app-installation-client.js";

const fixedNow = Date.parse(
  "2026-12-23T04:00:00.000Z"
);

const { privateKey } = generateKeyPairSync(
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

function jsonResponse(
  payload: unknown,
  status = 200
): Response {
  return new Response(
    JSON.stringify(payload),
    {
      status,
      headers: {
        "content-type": "application/json"
      }
    }
  );
}

function installationTokenResponse() {
  return {
    token: "temporary-installation-access-token",

    expires_at: new Date(
      fixedNow + 60 * 60 * 1000
    ).toISOString()
  };
}

function workflow(id: number) {
  return {
    id,

    name: `Workflow ${id}`,

    path: `.github/workflows/workflow-${id}.yml`,

    state: "active",

    html_url:
      `https://github.com/commitopsy/repository-1/actions/workflows/${id}`
  };
}

function createClient(
  fetchImpl: typeof fetch
): GithubAppInstallationClient {
  return new GithubAppInstallationClient(
    {
      clientId: "Iv1.commitopsy-test",
      privateKey: privateKeyPem
    },
    fetchImpl,
    () => fixedNow
  );
}

describe("GitHub App workflow discovery", () => {
  it(
    "retrieves and normalizes workflows across multiple pages",
    async () => {
      const requestedPages: number[] = [];

      const requests: Array<{
        url: string;
        init?: RequestInit;
      }> = [];

      const fetchImpl: typeof fetch = async (
        input,
        init
      ) => {
        const url = new URL(String(input));

        requests.push({
          url: url.toString(),
          init
        });

        if (
          url.pathname ===
          "/app/installations/12345/access_tokens"
        ) {
          return jsonResponse(
            installationTokenResponse()
          );
        }

        if (
          url.pathname !==
          "/repos/commitopsy/repository-1/actions/workflows"
        ) {
          return jsonResponse(
            { message: "Unexpected request" },
            404
          );
        }

        const page = Number(
          url.searchParams.get("page")
        );

        requestedPages.push(page);

        if (page === 1) {
          return jsonResponse({
            total_count: 101,

            workflows: Array.from(
              { length: 100 },
              (_, index) => workflow(index + 1)
            )
          });
        }

        if (page === 2) {
          return jsonResponse({
            total_count: 101,

            workflows: [
              workflow(101)
            ]
          });
        }

        return jsonResponse({
          total_count: 101,
          workflows: []
        });
      };

      const client = createClient(fetchImpl);

      const result =
        await client.listRepositoryWorkflows(
          "12345",
          "commitopsy/repository-1"
        );

      expect(requestedPages).toEqual([1, 2]);

      expect(result).toHaveLength(101);

      expect(result[0]).toEqual({
        id: "1",
        name: "Workflow 1",
        path: ".github/workflows/workflow-1.yml",
        state: "active",
        htmlUrl:
          "https://github.com/commitopsy/repository-1/actions/workflows/1"
      });

      expect(result[100]?.id).toBe("101");

      expect(requests).toHaveLength(3);

      const workflowRequest = requests[1];

      expect(workflowRequest?.url).toContain(
        "/repos/commitopsy/repository-1/actions/workflows"
      );

      expect(workflowRequest?.url).toContain(
        "per_page=100"
      );

      const headers = new Headers(
        workflowRequest?.init?.headers
      );

      expect(
        headers.get("Authorization")
      ).toBe(
        "Bearer temporary-installation-access-token"
      );
    }
  );

  it(
    "rejects malformed repository identities before making GitHub requests",
    async () => {
      let requestCount = 0;

      const fetchImpl: typeof fetch = async () => {
        requestCount += 1;

        return jsonResponse({});
      };

      const client = createClient(fetchImpl);

      await expect(
        client.listRepositoryWorkflows(
          "12345",
          "commitopsy/repository-1?redirect=example"
        )
      ).rejects.toMatchObject({
        code: "github_app_configuration_invalid"
      });

      await expect(
        client.listRepositoryWorkflows(
          "12345",
          "commitopsy/../other"
        )
      ).rejects.toMatchObject({
        code: "github_app_configuration_invalid"
      });

      expect(requestCount).toBe(0);
    }
  );

  it(
    "rejects duplicate workflow identities",
    async () => {
      const duplicate = workflow(1);

      const fetchImpl: typeof fetch = async (
        input
      ) => {
        const url = new URL(String(input));

        if (url.pathname.includes("/access_tokens")) {
          return jsonResponse(
            installationTokenResponse()
          );
        }

        return jsonResponse({
          total_count: 2,

          workflows: [
            duplicate,
            duplicate
          ]
        });
      };

      const client = createClient(fetchImpl);

      await expect(
        client.listRepositoryWorkflows(
          "12345",
          "commitopsy/repository-1"
        )
      ).rejects.toMatchObject({
        code: "github_api_response_invalid"
      });
    }
  );

  it(
    "rejects inconsistent workflow pagination totals",
    async () => {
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

            workflows: Array.from(
              { length: 100 },
              (_, index) => workflow(index + 1)
            )
          });
        }

        return jsonResponse({
          total_count: 102,

          workflows: [
            workflow(101)
          ]
        });
      };

      const client = createClient(fetchImpl);

      await expect(
        client.listRepositoryWorkflows(
          "12345",
          "commitopsy/repository-1"
        )
      ).rejects.toMatchObject({
        code: "workflow_pagination_incomplete"
      });
    }
  );

  it(
    "does not expose provider diagnostics or tokens on API failure",
    async () => {
      const fetchImpl: typeof fetch = async (
        input
      ) => {
        const url = new URL(String(input));

        if (url.pathname.includes("/access_tokens")) {
          return jsonResponse(
            installationTokenResponse()
          );
        }

        return jsonResponse({
          message: "sensitive GitHub diagnostics",
          token: "secret-token"
        }, 500);
      };

      const client = createClient(fetchImpl);

      try {
        await client.listRepositoryWorkflows(
          "12345",
          "commitopsy/repository-1"
        );

        throw new Error(
          "Expected workflow discovery to fail"
        );
      } catch (error) {
        expect(error).toBeInstanceOf(
          GithubAppInstallationClientError
        );

        expect(error).toMatchObject({
          code: "github_api_request_failed"
        });

        expect(String(error)).not.toContain(
          "sensitive GitHub diagnostics"
        );

        expect(String(error)).not.toContain(
          "secret-token"
        );
      }
    }
  );
});