import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createAppRouter } from "../src/app/router";
import {
  endpoint,
  ENDPOINT,
  incident,
  INVESTIGATION,
  investigation,
  OTHER_WORKSPACE_ID,
  replies,
  signedOut,
  source,
  workspace,
  WORKSPACE_ID,
  type Replies
} from "./fixtures";

const base = `/api/workspaces/${WORKSPACE_ID}`;
const page = { limit: 100, hasMore: false, nextCursor: null };

function open(path: string, api: Replies) {
  const calls: string[] = [];

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split("?")[0]}`;
    calls.push(key);
    const [status, body] = api[key] ?? [404, { error: "not_found" }];
    return Response.json(body, { status });
  });

  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [path] })
  );
  render(<RouterProvider router={router} />);

  return { router, api, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe("sessions", () => {
  it("sends signed-out visitors to sign in and remembers where they were", async () => {
    const { router } = open(`/w/${WORKSPACE_ID}`, signedOut);

    await screen.findByRole("button", { name: "Sign in with GitHub" });
    expect(router.state.location.search).toEqual({
      returnTo: `/w/${WORKSPACE_ID}`
    });
    // A first visit is not an expired session.
    expect(screen.queryByText(/session ended/)).not.toBeInTheDocument();
  });

  it("explains an expired session and forgets the cached account", async () => {
    const { router, api } = open("/", replies());
    await screen.findByRole("heading", { level: 1, name: "No open incidents" });

    Object.assign(api, signedOut);
    api[`GET ${base}/incidents`] = [401, { error: "unauthorized" }];
    await router.options.context.queryClient
      .refetchQueries({ queryKey: ["workspace"] })
      .catch(() => {});

    expect(await screen.findByText(/Your session ended/)).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({
      returnTo: `/w/${WORKSPACE_ID}`
    });
    expect(screen.queryByText("priya@example.com")).not.toBeInTheDocument();
    await vi.waitFor(() =>
      expect(
        router.options.context.queryClient.getQueryCache().getAll()
      ).toHaveLength(0)
    );
  });

  it("signs out through the API", async () => {
    const user = userEvent.setup();
    const { router, calls, api } = open(
      "/",
      replies({ "POST /api/auth/sign-out": [200, { success: true }] })
    );

    await user.click(
      await screen.findByRole("button", { name: /Account and theme/ })
    );
    const leave = await screen.findByRole("menuitem", { name: "Sign out" });
    Object.assign(api, signedOut);
    await user.click(leave);

    // Back on the public page, without a second page to sign in from.
    await screen.findByRole("heading", {
      name: "Production broke. We kept the receipts."
    });
    expect(router.state.location.pathname).toBe("/");
    expect(calls).toContain("POST /api/auth/sign-out");
    expect(screen.queryByText(/session ended/)).not.toBeInTheDocument();
  });
});

describe("workspaces", () => {
  it("opens the first workspace", async () => {
    const { router } = open("/", replies());

    await screen.findByText("Connected to northwind");
    expect(router.state.location.pathname).toBe(`/w/${WORKSPACE_ID}`);
  });

  it("switches between workspaces", async () => {
    const user = userEvent.setup();
    const { router } = open(
      "/",
      replies({
        "GET /api/workspaces": [
          200,
          {
            workspaces: [
              workspace(),
              workspace({ id: OTHER_WORKSPACE_ID, name: "Platform team" })
            ]
          }
        ]
      })
    );

    await user.click(await screen.findByRole("button", { name: /Workspace:/ }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Platform team" })
    );
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/w/${OTHER_WORKSPACE_ID}`)
    );
  });

  it("does not request data for a workspace the user is not in", async () => {
    const { calls } = open(`/w/${OTHER_WORKSPACE_ID}`, replies());

    await screen.findByRole("heading", { name: /don’t have access/ });
    expect(calls.some((call) => call.includes(OTHER_WORKSPACE_ID))).toBe(false);
  });

  it("handles a user without workspaces", async () => {
    open("/", replies({ "GET /api/workspaces": [200, { workspaces: [] }] }));
    await screen.findByRole("heading", { name: /not in a workspace/ });
  });
});

describe("overview", () => {
  const empty: Replies = {
    [`GET ${base}/endpoints`]: [200, { endpoints: [] }],
    [`GET ${base}/github-app/repositories`]: [200, { installations: [] }]
  };

  it("offers owners a way to connect GitHub", async () => {
    open("/", replies(empty));

    await screen.findByRole("heading", {
      name: "Nothing is being recorded yet"
    });
    expect(
      screen.getByRole("button", { name: "Connect GitHub" })
    ).toBeInTheDocument();
  });

  it("tells members who can connect GitHub", async () => {
    open(
      "/",
      replies({
        ...empty,
        "GET /api/workspaces": [
          200,
          { workspaces: [workspace({ role: "member" })] }
        ]
      })
    );

    await screen.findByText(/Ask a workspace owner or admin/);
    expect(
      screen.queryByRole("button", { name: "Connect GitHub" })
    ).not.toBeInTheDocument();
  });

  it("explains when the server has no GitHub App", async () => {
    open(
      "/",
      replies({
        [`GET ${base}/github-app/repositories`]: [404, { error: "not_found" }]
      })
    );
    await screen.findByText(/GitHub isn’t set up on this server/);
  });

  it("starts a new workspace with a test address in one click", async () => {
    const user = userEvent.setup();
    const { api, calls } = open("/", replies(empty));
    const steps = await screen.findByRole("region", {
      name: "Set up your first case"
    });
    expect(steps).toHaveTextContent("0 of 3 on record");

    const test = endpoint({
      name: "Broken test",
      url: "https://httpbin.org/status/503"
    });
    api[`POST ${base}/endpoints`] = [201, { endpoint: test }];
    api[`GET ${base}/endpoints`] = [200, { endpoints: [test] }];
    await user.click(
      within(steps).getByRole("button", { name: /Always fails/ })
    );

    expect(
      await within(steps).findByRole("link", { name: /Always fails/ })
    ).toHaveAttribute("href", `/w/${WORKSPACE_ID}/endpoints/1`);
    expect(steps).toHaveTextContent("1 of 3 on record");
    expect(calls).toContain(`POST ${base}/endpoints`);
    // Its checks are shown from here on.
    expect(screen.getByRole("region", { name: "Health" })).toBeInTheDocument();
  });

  it("explains why a test address can’t be added", async () => {
    const user = userEvent.setup();
    open(
      "/",
      replies({
        [`POST ${base}/endpoints`]: [409, { error: "endpoint_limit_reached" }]
      })
    );
    await user.click(
      await screen.findByRole("button", { name: /Always healthy/ })
    );
    await screen.findByText(/Pause one to make room/);
  });

  it("asks for the link once both sides are recorded", async () => {
    open("/", replies());

    expect(
      await screen.findByRole("link", { name: "Choose an address" })
    ).toHaveAttribute("href", `/w/${WORKSPACE_ID}/github`);
  });

  it.each([
    [
      "everything is recorded",
      {
        [`GET ${ENDPOINT}/deployment-sources`]: [
          200,
          { deploymentSources: [source()] }
        ]
      }
    ],
    [
      "it can’t tell",
      { [`GET ${ENDPOINT}/deployment-sources`]: [403, { error: "forbidden" }] }
    ],
    [
      "the person is a member",
      {
        "GET /api/workspaces": [
          200,
          { workspaces: [workspace({ role: "member" })] }
        ]
      }
    ]
  ] as Array<[string, Replies]>)(
    "leaves the first steps out when %s",
    async (_, over) => {
      const { router } = open("/", replies(over));

      await screen.findByText("Checking 1 endpoint");
      await vi.waitFor(() =>
        expect(router.options.context.queryClient.isFetching()).toBe(0)
      );
      expect(
        screen.queryByRole("region", { name: "Set up your first case" })
      ).not.toBeInTheDocument();
    }
  );

  it("names the endpoints that are failing", async () => {
    open(
      "/",
      replies({
        [`GET ${base}/incidents`]: [200, { incidents: [incident()], page }]
      })
    );

    await screen.findByRole("heading", { level: 1, name: "1 open incident" });
    const panel = screen.getByRole("region", { name: "Checkout API" });
    expect(panel).toHaveTextContent(/closes after two healthy checks/);
    expect(
      within(panel).getByRole("link", { name: "Investigate" })
    ).toHaveAttribute("href", `/w/${WORKSPACE_ID}/incidents/7`);
  });

  it("shows what was recorded before the newest open incident", async () => {
    const user = userEvent.setup();
    const { router } = open(
      "/",
      replies({
        [`GET ${base}/incidents`]: [200, { incidents: [incident()], page }],
        [INVESTIGATION]: [200, { investigation: investigation() }]
      })
    );

    await user.click(
      await screen.findByRole("button", { name: /Deployment to production/ })
    );
    await vi.waitFor(() =>
      expect(router.state.location).toMatchObject({
        pathname: `/w/${WORKSPACE_ID}/incidents/7`,
        search: { evidence: "deployment-7001" }
      })
    );
  });

  it("says an incident can’t close while its checks are paused", async () => {
    open(
      "/",
      replies({
        [`GET ${base}/endpoints`]: [
          200,
          { endpoints: [endpoint({ enabled: false })] }
        ],
        [`GET ${base}/incidents`]: [200, { incidents: [incident()], page }]
      })
    );

    await screen.findByText(/checks are paused, so the incident can’t close/);
  });

  it("keeps the rest of the page when one request fails, and retries it", async () => {
    const user = userEvent.setup();
    const { api } = open(
      "/",
      replies({ [`GET ${base}/endpoints`]: [403, { error: "forbidden" }] })
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/role in this workspace/);
    expect(
      await screen.findByText("Connected to northwind")
    ).toBeInTheDocument();

    api[`GET ${base}/endpoints`] = replies()[`GET ${base}/endpoints`]!;
    await user.click(within(alert).getByRole("button"));
    await screen.findByText("Checking 1 endpoint");
  });
});

describe("incidents", () => {
  it("lists incidents and loads older ones on request", async () => {
    const user = userEvent.setup();
    const { api } = open(
      `/w/${WORKSPACE_ID}/incidents`,
      replies({
        [`GET ${base}/incidents`]: [
          200,
          {
            incidents: [incident()],
            page: { limit: 30, hasMore: true, nextCursor: "7" }
          }
        ]
      })
    );

    const row = await screen.findByRole("link", { name: /Checkout API/ });
    expect(row).toHaveTextContent("Still failing");
    expect(row).toHaveAttribute("href", `/w/${WORKSPACE_ID}/incidents/7`);

    api[`GET ${base}/incidents`] = [
      200,
      {
        incidents: [
          incident({
            id: 6,
            status: "resolved",
            recoveredAt: "2026-12-20T14:14:11.000Z",
            endpoint: { id: 2, name: "Accounts API" }
          })
        ],
        page
      }
    ];
    await user.click(
      screen.getByRole("button", { name: "Show older incidents" })
    );
    expect(
      await screen.findByRole("link", { name: /Accounts API/ })
    ).toHaveTextContent("Failed for 12 min");
    expect(
      screen.queryByRole("button", { name: "Show older incidents" })
    ).not.toBeInTheDocument();
  });

  it("explains an empty list", async () => {
    open(`/w/${WORKSPACE_ID}/incidents`, replies());
    await screen.findByText(/No incidents have been recorded/);
  });
});

describe("investigation", () => {
  const path = `/w/${WORKSPACE_ID}/incidents/7`;

  it("separates what is linked from what is unknown", async () => {
    open(
      path,
      replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
    );

    await screen.findByRole("heading", {
      level: 1,
      name: "Checkout API failed for 12 min"
    });
    expect(screen.getByText("Linked by GitHub")).toBeInTheDocument();
    expect(screen.getByText("Close in time")).toBeInTheDocument();
    expect(screen.getByText("Not established")).toBeInTheDocument();
  });

  it("shows the selected evidence and keeps it in the address", async () => {
    const user = userEvent.setup();
    const { router } = open(
      path,
      replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
    );

    const details = await screen.findByRole("region", {
      name: "Selected evidence"
    });
    // The associated run is selected first.
    expect(
      within(details).getByRole("link", { name: /Open run on GitHub/ })
    ).toHaveAttribute(
      "href",
      "https://github.com/northwind/checkout/actions/runs/5001"
    );

    const deployment = screen.getByRole("button", {
      name: /Deployment to production/
    });
    await user.click(deployment);
    await within(details).findByText("GitHub named this exact run");
    expect(deployment).toHaveAttribute("aria-pressed", "true");
    expect(router.state.location.search).toEqual({
      evidence: "deployment-7001"
    });

    await user.click(screen.getByRole("button", { name: /Health checks/ }));
    await within(details).findByText("Confirmed the incident");
    await user.click(
      within(details).getByRole("button", { name: "Show all 29 checks" })
    );
    expect(within(details).getAllByRole("row")).toHaveLength(30);
  });

  it("does not turn an unsafe address into a link", async () => {
    const evidence = investigation();
    evidence.workflowEvidence.runs[0]!.htmlUrl = "javascript:alert(1)";
    open(
      path,
      replies({ [INVESTIGATION]: [200, { investigation: evidence }] })
    );

    await screen.findByText("The trail");
    expect(
      screen.queryByRole("link", { name: /Open run/ })
    ).not.toBeInTheDocument();
  });

  it("works without any GitHub evidence", async () => {
    const evidence = investigation({
      deploymentSources: [],
      deploymentStatuses: [],
      correlation: { outcome: "unmatched", reason: "no_deployment_mapping" }
    });
    Object.assign(evidence.workflowEvidence, {
      runs: [],
      association: {
        outcome: "insufficient_evidence",
        reason: "no_deployment_mapping"
      }
    });
    open(
      path,
      replies({ [INVESTIGATION]: [200, { investigation: evidence }] })
    );

    await screen.findByText(/No workflow runs or deployments were recorded/);
    expect(screen.getByText(/had no deployment source/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Health checks/ })
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("explains an incident that isn’t in the workspace", async () => {
    open(
      path,
      replies({ [INVESTIGATION]: [404, { error: "incident_not_found" }] })
    );
    await screen.findByRole("heading", { name: /isn’t in this workspace/ });
  });

  it("can retry after a failure", async () => {
    const user = userEvent.setup();
    const { api } = open(
      path,
      replies({ [INVESTIGATION]: [403, { error: "forbidden" }] })
    );

    const retry = await screen.findByRole("button", { name: "Try again" });
    api[INVESTIGATION] = [200, { investigation: investigation() }];
    await user.click(retry);
    await screen.findByText("The trail");
  });
});

describe("GitHub connection result", () => {
  it.each([
    ["?status=connected", "GitHub is connected", /are available/],
    ["?status=connected&sync=pending", "GitHub is connected", /hasn’t loaded/],
    ["?error=unauthorized", "Sign in to finish connecting", /session ended/],
    ["?error=made_up", "GitHub wasn’t connected", /Start again/],
    ["?status=made_up", "GitHub wasn’t connected", /Start again/],
    ["", "GitHub wasn’t connected", /Start again/]
  ])("explains %s", async (search, title, detail) => {
    open(`/github/connection${search}`, signedOut);

    await screen.findByRole("heading", { name: title });
    expect(screen.getByText(detail)).toBeInTheDocument();
  });
});

it("shows a page for unknown addresses", async () => {
  open("/nope", signedOut);
  await screen.findByRole("heading", { name: "There’s no page here" });
});
