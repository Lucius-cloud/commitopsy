import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Endpoint, HealthCheck } from "../src/api/contracts";
import { createAppRouter } from "../src/app/router";
import {
  checkEndpointInput,
  describeEndpoint,
  intervalChoices
} from "../src/pages/endpoints/model";
import { repositoryChoices } from "../src/pages/endpoints/source-form";
import {
  endpoint,
  ENDPOINT,
  history,
  incident,
  installation,
  replies,
  repository,
  source,
  workspace,
  WORKSPACE_ID,
  type Replies
} from "./fixtures";

const base = `/api/workspaces/${WORKSPACE_ID}`;
const list = `/w/${WORKSPACE_ID}/endpoints`;
const member: Replies = {
  "GET /api/workspaces": [200, { workspaces: [workspace({ role: "member" })] }]
};

function open(path: string, api: Replies) {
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

  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [path] })
  );
  render(<RouterProvider router={router} />);

  return {
    api,
    router,
    sent: (key: string) => calls.filter((call) => call.key === key)
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("endpoint state", () => {
  const now = Date.parse("2026-12-20T14:00:00.000Z");
  const check = (secondsAgo: number, over = {}) =>
    ({
      id: 1,
      checkedAt: new Date(now - secondsAgo * 1000).toISOString(),
      outcome: "healthy",
      httpStatus: 200,
      latencyMs: 80,
      failureCode: null,
      ...over
    }) as HealthCheck;

  it.each([
    ["paused", { enabled: false }, [check(5)]],
    ["waiting", {}, []],
    ["healthy", {}, [check(5)]],
    ["failing", {}, [check(5, { outcome: "unhealthy" }), check(65)]],
    // Late by less than three intervals and a minute is still current.
    ["healthy", {}, [check(239)]],
    ["stale", {}, [check(241)]]
  ])("is %s", (kind, over, checks) => {
    expect(describeEndpoint(endpoint(over) as Endpoint, checks, now).kind).toBe(
      kind
    );
  });
});

describe("endpoint input", () => {
  it.each([
    ["", /Enter an address/],
    ["example.com", /starts with https/],
    ["http://example.com", /starts with https/],
    ["https://a:b@example.com", /user name and password/],
    [" https://CHECKOUT.example.com/health ", /Checkout API already checks/]
  ])("refuses %s", (url, message) => {
    expect(checkEndpointInput({ name: "A", url }, [endpoint()]).url).toMatch(
      message
    );
  });

  it("accepts a new https address", () => {
    expect(
      checkEndpointInput({ name: "A", url: "https://a.example.com" }, [
        endpoint()
      ])
    ).toEqual({});
  });

  it("keeps an unusual interval as a choice", () => {
    expect(intervalChoices(45)).toContain(45);
    expect(intervalChoices(60)).toHaveLength(8);
  });
});

it("offers only repositories the API accepts", () => {
  const choices = repositoryChoices([
    installation({
      repositories: [
        repository({ fullName: "b/b" }),
        repository({ repositoryId: "2", fullName: "a/a" }),
        repository({ repositoryId: "3", archived: true }),
        repository({ repositoryId: "4", disabled: true })
      ]
    }),
    installation({ installationId: "43", status: "suspended" })
  ] as Parameters<typeof repositoryChoices>[0]);

  expect(choices.map(({ label }) => label)).toEqual(["a/a", "b/b"]);
});

describe("endpoint list", () => {
  it("shows the state of each endpoint", async () => {
    open(
      list,
      replies({
        [`GET ${ENDPOINT}/health-history`]: [200, history([false, true])]
      })
    );

    const row = await screen.findByRole("link", { name: /Checkout API/ });
    await within(row).findByText("Failed, HTTP 503");
  });

  it("adds an endpoint and opens it", async () => {
    const user = userEvent.setup();
    const { api, sent, router } = open(
      list,
      replies({
        [`GET ${base}/endpoints`]: [200, { endpoints: [] }],
        [`POST ${base}/endpoints`]: [422, { error: "dns_resolution_failed" }]
      })
    );

    await user.click(
      await screen.findByRole("button", { name: "Add endpoint" })
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Add an endpoint"
    });
    const save = within(dialog).getByRole("button", { name: "Add endpoint" });
    const address = within(dialog).getByLabelText("Address");

    await user.click(save);
    expect(within(dialog).getByText("Enter a name.")).toBeInTheDocument();
    expect(sent(`POST ${base}/endpoints`)).toHaveLength(0);

    await user.type(within(dialog).getByLabelText("Name"), "Checkout API");
    await user.type(address, "https://chekout.example.com");
    await user.click(save);
    await within(dialog).findByText(/couldn’t be found/);
    expect(address).toHaveAttribute("aria-invalid", "true");

    api[`POST ${base}/endpoints`] = [201, { endpoint: endpoint() }];
    await user.clear(address);
    await user.type(address, "https://checkout.example.com/health");
    await user.click(save);

    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`${list}/1`)
    );
    expect(sent(`POST ${base}/endpoints`).at(-1)?.body).toEqual({
      name: "Checkout API",
      url: "https://checkout.example.com/health",
      intervalSeconds: 60
    });
  });

  it("offers members nothing they can’t do", async () => {
    open(
      list,
      replies({
        ...member,
        [`GET ${base}/endpoints`]: [200, { endpoints: [] }]
      })
    );

    await screen.findByText(/Ask a workspace owner or admin/);
    expect(
      screen.queryByRole("button", { name: "Add endpoint" })
    ).not.toBeInTheDocument();
  });
});

describe("endpoint page", () => {
  const path = `${list}/1`;

  it("pauses and edits", async () => {
    const user = userEvent.setup();
    const { api, sent } = open(
      path,
      replies({
        [`PATCH ${ENDPOINT}`]: [200, { endpoint: endpoint({ enabled: false }) }]
      })
    );

    await user.click(await screen.findByRole("button", { name: "Manage" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Pause checks" })
    );
    expect(sent(`PATCH ${ENDPOINT}`)[0]?.body).toEqual({ enabled: false });

    api[`GET ${ENDPOINT}`] = [200, { endpoint: endpoint({ enabled: false }) }];
    await user.click(screen.getByRole("button", { name: "Manage" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit endpoint" })
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit endpoint" });
    expect(within(dialog).queryByLabelText("Address")).not.toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByLabelText("Check every"),
      "5 min"
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    );
    await screen.findByText("Paused");
    expect(sent(`PATCH ${ENDPOINT}`)[1]?.body).toEqual({
      name: "Checkout API",
      intervalSeconds: 300
    });
  });

  it("loads older checks without repeating any", async () => {
    const user = userEvent.setup();
    const latest = history(Array<boolean>(12).fill(true), {
      hasMore: true,
      nextCursor: "989"
    });
    const { api } = open(
      path,
      replies({ [`GET ${ENDPOINT}/health-history`]: [200, latest] })
    );
    const rows = () => screen.getAllByRole("row").length - 1;

    const more = await screen.findByRole("button", {
      name: "Show older checks"
    });
    expect(rows()).toBe(8);
    await user.click(more);
    await vi.waitFor(() => expect(rows()).toBe(12));

    const older = history([true, false]);
    older.healthChecks.forEach((item, index) => (item.id = 900 - index));
    api[`GET ${ENDPOINT}/health-history`] = [200, older];
    await user.click(
      await screen.findByRole("button", { name: "Show older checks" })
    );
    await vi.waitFor(() => expect(rows()).toBe(14));
    expect(
      screen.queryByRole("button", { name: "Show older checks" })
    ).not.toBeInTheDocument();
  });

  it("lists only this endpoint’s incidents", async () => {
    open(
      path,
      replies({
        [`GET ${base}/incidents`]: [
          200,
          {
            incidents: [
              incident(),
              incident({ id: 8, endpoint: { id: 2, name: "Accounts API" } })
            ],
            page: { limit: 100, hasMore: false, nextCursor: null }
          }
        ]
      })
    );

    await screen.findByText("Still failing");
    expect(screen.queryByText("Accounts API")).not.toBeInTheDocument();
  });

  it("links a repository and its production workflow", async () => {
    const user = userEvent.setup();
    const { sent, api } = open(
      path,
      replies({
        [`PUT ${ENDPOINT}/deployment-source`]: [
          200,
          { deploymentSource: source(), replaced: false }
        ]
      })
    );

    await user.click(
      await screen.findByRole("button", { name: "Choose source" })
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Save source" })
    );
    expect(
      within(dialog).getByText("Choose a repository.")
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("Repository"), "check");
    await user.click(
      await screen.findByRole("option", { name: "northwind/checkout" })
    );
    await within(dialog).findByRole("option", { name: /Deploy/ });
    await user.selectOptions(
      within(dialog).getByLabelText("Production workflow"),
      "2001"
    );
    api[`GET ${ENDPOINT}/deployment-sources`] = [
      200,
      { deploymentSources: [source()] }
    ];
    await user.click(
      within(dialog).getByRole("button", { name: "Save source" })
    );

    await screen.findByText(".github/workflows/deploy.yml");
    expect(sent(`PUT ${ENDPOINT}/deployment-source`)[0]?.body).toEqual({
      installationId: "42",
      repositoryId: "1001",
      environment: "production",
      productionWorkflowId: "2001"
    });
  });

  it("asks before removing a source, and shows earlier ones", async () => {
    const user = userEvent.setup();
    const { sent } = open(
      path,
      replies({
        [`GET ${ENDPOINT}/deployment-sources`]: [
          200,
          {
            deploymentSources: [
              source({ id: 1, retiredAt: "2026-11-02T09:00:00.000Z" }),
              source()
            ]
          }
        ],
        [`DELETE ${ENDPOINT}/deployment-source`]: [
          200,
          { deploymentSource: source() }
        ]
      })
    );

    await screen.findByText("Earlier sources (1)");
    await user.click(
      await screen.findByRole("button", { name: "Remove source" })
    );
    expect(sent(`DELETE ${ENDPOINT}/deployment-source`)).toHaveLength(0);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Remove source"
      })
    );
    await vi.waitFor(() =>
      expect(sent(`DELETE ${ENDPOINT}/deployment-source`)).toHaveLength(1)
    );
  });

  it("gives members a page without controls", async () => {
    open(path, replies(member));

    await screen.findByText(/owner or admin to choose one/);
    for (const name of ["Manage", "Choose source"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("explains an endpoint that isn’t in the workspace", async () => {
    open(
      path,
      replies({ [`GET ${ENDPOINT}`]: [404, { error: "endpoint_not_found" }] })
    );
    await screen.findByRole("heading", { name: /isn’t in this workspace/ });
  });
});
