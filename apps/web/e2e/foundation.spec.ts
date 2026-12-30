import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  at,
  endpoint,
  ENDPOINT,
  history,
  incident,
  installation,
  INVESTIGATION,
  investigation,
  linkedDeployment,
  run,
  OTHER_WORKSPACE_ID,
  replies,
  repository,
  signedOut,
  source,
  workspace,
  WORKSPACE_ID,
  type Replies
} from "../tests/fixtures";

const base = `/api/workspaces/${WORKSPACE_ID}`;

async function stub(page: Page, api: Replies) {
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    const [status, json] = api[key] ?? [404, { error: "not_found" }];
    return route.fulfill({ status, json });
  });
}

// Realistic long values, near the limits the API accepts.
const longName =
  "Bartholomew Wiśniewska-Kowalczyk's Payments and Reconciliation Workspace";
const worstCase = replies({
  "GET /api/workspaces": [
    200,
    {
      workspaces: [
        workspace({ name: longName }),
        workspace({ id: OTHER_WORKSPACE_ID, name: "Platform" })
      ]
    }
  ],
  [`GET ${base}/incidents`]: [
    200,
    {
      incidents: Array.from({ length: 8 }, (_, id) =>
        incident({
          id: id + 1,
          endpoint: {
            id,
            name: "payments-reconciliation-settlement-export-production-eu-central-1.internal"
          }
        })
      ),
      page: { limit: 100, hasMore: true, nextCursor: "1" }
    }
  ],
  [`GET ${base}/github-app/repositories`]: [
    200,
    {
      installations: [
        installation({ accountLogin: "northwind-industries-holdings-eu" }),
        installation({ accountLogin: "bartholomew-fitzgerald-consulting" })
      ]
    }
  ]
});

// Long names, unclear evidence, and a run that never reported its end.
const unclear = investigation({
  correlation: { outcome: "ambiguous", reason: "multiple_successful_deployments", deploymentIds: ["7001", "7002"] }
});
unclear.endpoint.name = "payments-reconciliation-settlement-export-production-eu-central-1.internal";
Object.assign(unclear.incident, { status: "open", recoveredAt: null, resolvedAt: null });
Object.assign(unclear.workflowEvidence, {
  association: { outcome: "ambiguous", reason: "multiple_eligible_runs" },
  excluded: [
    { evidence: "workflow_run", reason: "unverified_provenance", eventCount: 1204 }
  ],
  runs: [
    run({
      workflowName: "Deploy payments and reconciliation services to production",
      branch: "release/2026-12-payments-reconciliation-settlement-export",
      startedAt: at(-40)
    }),
    run({
      runId: "5002",
      runAttempt: 3,
      startedAt: at(-6),
      completedAt: null,
      stateAtIncident: "unconfirmed",
      conclusionAtIncident: null,
      conflicts: ["conflicting_conclusion"],
      deployments: [
        linkedDeployment({ deploymentId: "7002", basis: "same_commit", createdAt: at(-2) })
      ]
    })
  ]
});
const investigationPath = `/w/${WORKSPACE_ID}/incidents/7`;

const longEndpoint = endpoint({
  name: "payments-reconciliation-settlement-export-production-eu-central-1.internal",
  url: "https://payments-reconciliation-settlement-export.eu-central-1.example.com/internal/health/ready?verbose=true"
});
const mixedHistory = history(
  Array.from({ length: 100 }, (_, index) => index > 3 && index % 17 !== 0)
);

const manyRepositories = [
  installation({
    accountLogin: "northwind-industries-holdings-eu",
    repositories: Array.from({ length: 30 }, (_, index) =>
      repository({
        repositoryId: String(index + 1),
        fullName: `northwind-industries-holdings-eu/payments-reconciliation-settlement-export-${index + 1}`,
        archived: index === 2
      })
    )
  }),
  installation({ installationId: "43", accountLogin: "fabrikam", status: "suspended" })
];

const screens: Array<[string, string, Replies, string]> = [
  ["landing page", "/", signedOut, "Rewind the outage"],
  ["sign-in", "/sign-in?expired=true", signedOut, "Sign in"],
  [
    "empty workspace",
    "/",
    replies({
      [`GET ${base}/endpoints`]: [200, { endpoints: [] }],
      [`GET ${base}/github-app/repositories`]: [200, { installations: [] }]
    }),
    "Nothing is being recorded yet"
  ],
  [
    "half-recorded workspace",
    "/",
    replies({
      [`GET ${base}/endpoints`]: [
        200,
        {
          endpoints: [
            endpoint({ name: "Healthy test", url: "https://example.com/" })
          ]
        }
      ]
    }),
    "Health and changes are both being recorded"
  ],
  ["worst-case data", "/", worstCase, "8 open incidents"],
  [
    "failing workspace",
    "/",
    replies({
      ...worstCase,
      [`GET ${base}/endpoints`]: [
        200,
        { endpoints: [longEndpoint, endpoint({ id: 2, enabled: false })] }
      ],
      [`GET ${ENDPOINT}/health-history`]: [200, mixedHistory],
      [`GET ${base}/incidents/8/investigation`]: [
        200,
        { investigation: unclear }
      ],
      [`GET ${base}/incidents/1/investigation`]: [
        200,
        { investigation: unclear }
      ]
    }),
    "8 open incidents"
  ],
  ["incident list", `/w/${WORKSPACE_ID}/incidents`, worstCase, "Incidents"],
  [
    "investigation",
    investigationPath,
    replies({ [INVESTIGATION]: [200, { investigation: investigation() }] }),
    "Checkout API failed for 12 min"
  ],
  [
    "unclear investigation",
    `${investigationPath}?evidence=health`,
    replies({
      ...worstCase,
      [INVESTIGATION]: [200, { investigation: unclear }]
    }),
    "is failing"
  ],
  [
    "endpoint list",
    `/w/${WORKSPACE_ID}/endpoints`,
    replies({
      ...worstCase,
      [`GET ${base}/endpoints`]: [200, { endpoints: [longEndpoint] }],
      [`GET ${ENDPOINT}/health-history`]: [200, mixedHistory]
    }),
    "Endpoints"
  ],
  [
    "endpoint",
    `/w/${WORKSPACE_ID}/endpoints/1`,
    replies({
      ...worstCase,
      [`GET ${ENDPOINT}`]: [200, { endpoint: longEndpoint }],
      [`GET ${ENDPOINT}/health-history`]: [200, mixedHistory],
      [`GET ${ENDPOINT}/deployment-sources`]: [
        200,
        {
          deploymentSources: [
            source({ id: 1, retiredAt: at(0) }),
            source({
              repositoryFullName:
                "northwind-industries-holdings-eu/payments-reconciliation-settlement-export"
            })
          ]
        }
      ]
    }),
    "payments-reconciliation"
  ],
  [
    "GitHub",
    `/w/${WORKSPACE_ID}/github`,
    replies({
      ...worstCase,
      [`GET ${base}/github-app/repositories`]: [200, { installations: manyRepositories }],
      [`GET ${base}/endpoints`]: [200, { endpoints: [longEndpoint] }],
      [`GET ${ENDPOINT}/deployment-sources`]: [200, { deploymentSources: [source()] }]
    }),
    "GitHub"
  ],
  [
    "connection result",
    "/github/connection?error=github_installation_conflict",
    signedOut,
    "can’t be linked"
  ]
];

for (const [name, path, api, heading] of screens) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`${name} is accessible in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await stub(page, api);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
    });
  }

  test(`${name} fits every width`, async ({ page }) => {
    await stub(page, api);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);

    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 800 });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
}

test("a source can be chosen by keyboard on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stub(page, replies());
  await page.goto(`/w/${WORKSPACE_ID}/endpoints/1`);

  const choose = page.getByRole("button", { name: "Choose source" });
  await choose.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Repository").fill("check");
  await expect(
    page.getByRole("option", { name: "northwind/checkout" })
  ).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Repository")).toHaveValue("northwind/checkout");
  await expect(dialog.getByLabel("Production workflow")).toBeEnabled();
  await dialog.getByRole("button", { name: "Save source" }).click();
  await expect(dialog.getByText("Choose a workflow.")).toBeVisible();

  const { violations } = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The whole table is readable without scrolling sideways.
  const table = page.getByRole("region", { name: "Health check results" });
  expect(
    await table.evaluate((node) => node.scrollWidth - node.clientWidth)
  ).toBeLessThanOrEqual(0);
  await expect(choose).toBeFocused();
});

test("the trail keeps labels clear of its marks on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stub(
    page,
    replies({ [INVESTIGATION]: [200, { investigation: unclear }] })
  );
  await page.goto(investigationPath);

  const health = page.getByRole("button", { name: /Health checks/ });
  const note = await health.getByText(/healthy, .* failed/).boundingBox();
  const mark = await health.locator("svg").first().boundingBox();
  expect(note!.y + note!.height).toBeLessThanOrEqual(mark!.y);
});

test("menus work by keyboard and the theme survives a reload", async ({
  page
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await stub(page, worstCase);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();

  const account = page.getByRole("button", { name: /Account and theme/ });
  await account.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();

  const { violations } = await new AxeBuilder({ page })
    .include('[role="menu"]')
    .analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);

  await page.keyboard.press("d");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(account).toBeFocused();

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("an unreachable API can be retried", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Commitopsy couldn’t load" })
  ).toBeVisible({ timeout: 15_000 });

  await page.unroute("**/api/**");
  await stub(page, replies());
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Connected to northwind")).toBeVisible();
});

test("the outage rewinds while scrolling and stays readable", async ({
  page
}) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await stub(page, signedOut);
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });

  const title = page.getByRole("heading", { level: 1 });
  const ending = page.getByRole("heading", {
    name: "It came first. That isn’t proof."
  });
  await expect(ending.locator("..")).toHaveCSS("opacity", "0");
  await page.evaluate(() =>
    window.scrollTo({ top: window.innerHeight * 4.9, behavior: "instant" })
  );
  await expect(ending.locator("..")).toHaveCSS("opacity", "1");
  await expect(ending).toBeInViewport();
  await expect(title.locator("..")).toHaveCSS("opacity", "0");

  // Reaching a hidden button by keyboard brings it back into view.
  await page
    .getByRole("main")
    .getByRole("button", { name: "Sign in with GitHub" })
    .first()
    .focus();
  await expect(title.locator("..")).toHaveCSS("opacity", "1");
  await expect(title).toBeInViewport();
  expect(errors).toEqual([]);
});

test("the outage can be rewound by keyboard", async ({ page }) => {
  await stub(page, signedOut);
  await page.goto("/");
  const player = page.getByRole("slider", { name: "Rewind the outage" });
  await expect(player).toHaveAttribute(
    "aria-valuetext",
    "7 min after the first failure"
  );

  await player.focus();
  for (let press = 0; press < 20; press += 1) {
    await page.keyboard.press("ArrowLeft");
    await expect(player).toHaveValue(String(6.5 - press * 0.5));
  }
  await expect(player).toHaveAttribute(
    "aria-valuetext",
    "3 min before the first failure"
  );
  await expect(
    page.getByRole("heading", { name: "A deployment had just finished." }).locator("..")
  ).toHaveCSS("opacity", "1");
});

test("the first button fits on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 620 });
  await stub(page, signedOut);
  await page.goto("/");
  await expect(
    page
      .getByRole("main")
      .getByRole("button", { name: "Sign in with GitHub" })
      .first()
  ).toBeInViewport({ ratio: 1 });
});

const countFrames = (page: Page) =>
  page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    let frames = 0;
    window.requestAnimationFrame = (callback) => {
      frames += 1;
      document.documentElement.dataset.frames = String(frames);
      return request(callback);
    };
  });

/** An open tab must not keep the graphics card busy. */
const expectRest = async (page: Page) => {
  const frames = () =>
    page.evaluate(() => document.documentElement.dataset.frames);

  await expect(async () => {
    const before = await frames();
    await page.waitForTimeout(400);
    expect(await frames()).toBe(before);
  }).toPass({ timeout: 25_000 });
};

test("the overview draws its health checks, then rests", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await countFrames(page);
  await stub(page, replies());
  await page.goto("/");

  await expect(page.locator("canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expectRest(page);
  expect(errors).toEqual([]);
});

test("an incident can be rewound by keyboard", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await stub(
    page,
    replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
  );
  await page.goto(investigationPath);

  const player = page.getByRole("slider", { name: "Rewind this incident" });
  const failure = page.getByText("First failure", { exact: true });
  await expect(page.locator("canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expect(failure).toHaveCount(1);

  // The incident isn't on show before it began.
  await player.focus();
  await page.keyboard.press("Home");
  await expect(failure).toHaveCount(0);
  await page.keyboard.press("End");
  await expect(failure).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("a suspect can be questioned and accused on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await stub(page, signedOut);
  await page.goto("/");

  await page.getByRole("button", { name: "Question Deployment" }).click();
  const accuse = page.getByRole("button", { name: "Accuse Deployment" });
  // The answer is below the suspects, so the page moves to it.
  await expect(accuse).toBeInViewport({ ratio: 1 });
  await accuse.click();
  await expect(page.locator("#statement")).toContainText("Not established");
  const { violations } = await new AxeBuilder({ page })
    .include("#suspects")
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
});

test("a click on the ground makes a wave that ends", async ({ page }) => {
  await countFrames(page);
  await stub(page, signedOut);
  await page.goto("/");
  await expect(page.locator("canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expectRest(page);
  const before = await page.evaluate(() =>
    Number(document.documentElement.dataset.frames)
  );

  await page.mouse.click(400, 560);
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(() => Number(document.documentElement.dataset.frames))
  ).toBeGreaterThan(before + 5);
  await expectRest(page);
});
