import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../src/app/router";
import { manageUrl, rememberWorkspace } from "../src/pages/github/model";
import {
  ENDPOINT,
  installation,
  replies,
  repository,
  source,
  workspace,
  WORKSPACE_ID,
  type Replies
} from "./fixtures";

const base = `/api/workspaces/${WORKSPACE_ID}`;
const CATALOG = `GET ${base}/github-app/repositories`;
const SYNC = `POST ${base}/github-app/repositories/sync`;
const WORKFLOWS = `GET ${base}/github-app/repositories/1001/workflows`;
const member: Replies = {
  "GET /api/workspaces": [200, { workspaces: [workspace({ role: "member" })] }]
};

function open(api: Replies, path = `/w/${WORKSPACE_ID}/github`) {
  const calls: Array<{ key: string; body: unknown }> = [];

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split("?")[0]}`;
    calls.push({
      key,
      body: init.body ? JSON.parse(String(init.body)) : undefined
    });
    const [status, body] = api[key] ?? [404, { error: "not_found" }];
    return Response.json(body, { status });
  });

  render(
    <RouterProvider
      router={createAppRouter(createMemoryHistory({ initialEntries: [path] }))}
    />
  );

  return {
    api,
    sent: (key: string) => calls.filter((call) => call.key === key)
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it("points to the right settings page for each kind of account", () => {
  const account = { accountLogin: "northwind", installationId: "42" };

  expect(manageUrl({ ...account, accountType: "Organization" })).toBe(
    "https://github.com/organizations/northwind/settings/installations/42"
  );
  expect(manageUrl({ ...account, accountType: "User" })).toBe(
    "https://github.com/settings/installations/42"
  );
});

describe("GitHub page", () => {
  it("refreshes the repositories", async () => {
    const user = userEvent.setup();
    const { api, sent } = open(
      replies({
        [SYNC]: [200, { status: "synced", generation: 2, repositoryCount: 1 }]
      })
    );

    const refresh = await screen.findByRole("button", {
      name: "Refresh repositories"
    });
    api[CATALOG] = [
      200,
      {
        installations: [
          installation({
            repositories: [repository({ fullName: "northwind/new-service" })]
          })
        ]
      }
    ];
    await user.click(refresh);

    await screen.findByText("northwind/new-service");
    expect(sent(SYNC)[0]?.body).toEqual({ installationId: "42" });
  });

  it("explains a failed refresh and keeps the list", async () => {
    const user = userEvent.setup();
    open(
      replies({ [SYNC]: [502, { error: "github_repository_sync_failed" }] })
    );

    await user.click(
      await screen.findByRole("button", { name: "Refresh repositories" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /so the list is unchanged/
    );
    expect(screen.getByText("northwind/checkout")).toBeInTheDocument();
  });

  it("asks GitHub for workflows only when a repository is opened", async () => {
    const user = userEvent.setup();
    const { sent } = open(replies());

    const name = await screen.findByText("northwind/checkout");
    expect(sent(WORKFLOWS)).toHaveLength(0);
    await user.click(name);
    await screen.findByText(".github/workflows/test.yml");
    expect(sent(WORKFLOWS)).toHaveLength(1);
  });

  it("does not ask for workflows of an archived repository", async () => {
    const user = userEvent.setup();
    const { sent } = open(
      replies({
        [CATALOG]: [
          200,
          {
            installations: [
              installation({ repositories: [repository({ archived: true })] })
            ]
          }
        ]
      })
    );

    await user.click(await screen.findByText("northwind/checkout"));
    await screen.findByText(/is archived on GitHub/);
    expect(sent(WORKFLOWS)).toHaveLength(0);
  });

  it("searches long lists", async () => {
    const user = userEvent.setup();
    open(
      replies({
        [CATALOG]: [
          200,
          {
            installations: [
              installation({
                repositories: Array.from({ length: 45 }, (_, index) =>
                  repository({
                    repositoryId: String(index + 1),
                    fullName: `northwind/service-${index + 1}`
                  })
                )
              })
            ]
          }
        ]
      })
    );

    await screen.findByRole("button", { name: "Show more (25 left)" });
    await user.type(screen.getByRole("searchbox"), "SERVICE-44");
    await screen.findByText("1 of 45 repositories match");
    expect(screen.getByText("northwind/service-44")).toBeInTheDocument();
    expect(screen.queryByText("northwind/service-1")).not.toBeInTheDocument();
  });

  it("shows that a connection was uninstalled when a refresh finds out", async () => {
    const user = userEvent.setup();
    const { api } = open(
      replies({ [SYNC]: [409, { error: "github_installation_not_active" }] })
    );

    const refresh = await screen.findByRole("button", {
      name: "Refresh repositories"
    });
    api[CATALOG] = [
      200,
      { installations: [installation({ status: "removed", repositories: [] })] }
    ];
    await user.click(refresh);

    await screen.findByText(/was uninstalled from this account/);
    expect(
      screen.queryByRole("button", { name: "Refresh repositories" })
    ).not.toBeInTheDocument();
  });

  it("lets a suspended connection be refreshed once it is restored", async () => {
    open(
      replies({
        [CATALOG]: [
          200,
          { installations: [installation({ status: "suspended" })] }
        ]
      })
    );

    await screen.findByText(/Access is suspended on GitHub/);
    expect(
      screen.getByRole("button", { name: "Refresh repositories" })
    ).toBeEnabled();
  });

  it("shows which repository each endpoint uses", async () => {
    open(
      replies({
        [`GET ${ENDPOINT}/deployment-sources`]: [
          200,
          { deploymentSources: [source()] }
        ]
      })
    );

    const row = await screen.findByRole("link", { name: /Checkout API/ });
    await within(row).findByText("northwind/checkout");
    expect(row).toHaveTextContent(".github/workflows/deploy.yml");
  });

  it("lets members look but not change", async () => {
    open(replies(member));

    await screen.findByText("northwind/checkout");
    for (const name of [/Refresh/, /Connect/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole("link", { name: /Manage on GitHub/ })
    ).not.toBeInTheDocument();
  });

  it("handles no connection and no GitHub App", async () => {
    open(replies({ [CATALOG]: [200, { installations: [] }] }));
    await screen.findByText("No GitHub account is connected");
    expect(
      screen.getByRole("button", { name: "Connect GitHub" })
    ).toBeInTheDocument();
    // What connecting adds, as two receipts.
    expect(
      screen.getByRole("heading", { name: "The same outage, twice" })
    ).toBeInTheDocument();
    expect(screen.getByText("Deployment finished")).toBeInTheDocument();
    expect(screen.getByText("yours to confirm")).toBeInTheDocument();
  });

  it("explains a server without a GitHub App", async () => {
    open(replies({ [CATALOG]: [404, { error: "not_found" }] }));
    await screen.findByText("GitHub isn’t set up on this server");
  });
});

it("returns to the workspace that started connecting", async () => {
  rememberWorkspace(WORKSPACE_ID);
  open(replies(), "/github/connection?status=connected");

  expect(
    await screen.findByRole("link", { name: "Open the GitHub page" })
  ).toHaveAttribute("href", `/w/${WORKSPACE_ID}/github`);
});
