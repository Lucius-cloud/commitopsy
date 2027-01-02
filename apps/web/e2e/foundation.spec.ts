import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  at,
  candidate,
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
  correlation: {
    outcome: "ambiguous",
    reason: "multiple_successful_deployments",
    deploymentIds: ["7001", "7002"]
  },
  deploymentDecision: {
    truncated: true,
    candidates: [
      candidate({ deploymentId: "7002", reportedAt: at(-2) }),
      candidate({ deploymentId: "7001" }),
      candidate(
        {
          deploymentId: null,
          environment: null,
          commitSha: null,
          createdAt: null,
          state: null,
          reportedAt: null,
          verdict: "unclear"
        },
        {
          environment: "unknown",
          recorded: "unknown",
          succeeded: "unknown",
          in_window: "unknown",
          linked: "unknown"
        }
      ),
      candidate(
        {
          deploymentId: "7004",
          environment:
            "staging-payments-reconciliation-settlement-export-eu-central-1",
          repositoryFullName:
            "northwind-industries-holdings-eu/payments-reconciliation-settlement-export",
          verdict: "ruled_out"
        },
        { environment: "failed" }
      )
    ]
  }
});
unclear.endpoint.name =
  "payments-reconciliation-settlement-export-production-eu-central-1.internal";
Object.assign(unclear.incident, {
  status: "open",
  recoveredAt: null,
  resolvedAt: null
});
Object.assign(unclear.workflowEvidence, {
  association: { outcome: "ambiguous", reason: "multiple_eligible_runs" },
  excluded: [
    {
      evidence: "workflow_run",
      reason: "unverified_provenance",
      eventCount: 1204
    }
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
        linkedDeployment({
          deploymentId: "7002",
          basis: "same_commit",
          createdAt: at(-2)
        })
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
  installation({
    installationId: "43",
    accountLogin: "fabrikam",
    status: "suspended"
  })
];

const screens: Array<[string, string, Replies, string]> = [
  ["landing page", "/", signedOut, "We kept the receipts"],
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
    "No open incidents"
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
      [`GET ${base}/github-app/repositories`]: [
        200,
        { installations: manyRepositories }
      ],
      [`GET ${base}/endpoints`]: [200, { endpoints: [longEndpoint] }],
      [`GET ${ENDPOINT}/deployment-sources`]: [
        200,
        { deploymentSources: [source()] }
      ]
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
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        heading
      );

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual(
        []
      );
    });
  }

  test(`${name} fits every width`, async ({ page }) => {
    await stub(page, api);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      heading
    );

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
  await expect(dialog.getByLabel("Repository")).toHaveValue(
    "northwind/checkout"
  );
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

test("the trail keeps labels clear of its marks on a phone", async ({
  page
}) => {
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
  await expect(
    page.getByRole("link", { name: "Skip to content" })
  ).toBeFocused();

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

/** The town on the front page, once it is built or given up. */
const settled = (page: Page) =>
  expect(async () => {
    const canvas = page.locator("main canvas").first();
    const built = await canvas.evaluate((element) => {
      const { opacity } = getComputedStyle(element);
      return opacity === "1";
    });
    expect(built || (await drawsInSoftware(page))).toBe(true);
  }).toPass({ timeout: 25_000 });

const road = (page: Page) =>
  page.getByRole("region", { name: "How a receipt is read" });

const scrollToStop = (page: Page, stop: number) =>
  road(page).evaluate((element, at) => {
    const { top, height } = element.getBoundingClientRect();
    window.scrollTo({
      top: window.scrollY + top + ((height - window.innerHeight) * at) / 7,
      behavior: "instant"
    });
  }, stop);

/** Cards that aren't there yet are still inside the printer. */
const printed = (page: Page, name: string) =>
  page
    .getByRole("heading", { name })
    .locator("xpath=ancestor::*[contains(@class, 'will-change')]");

test("the road is travelled by scrolling, forward, back and fast", async ({
  page
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await stub(page, signedOut);
  await page.goto("/");
  await settled(page);

  const title = page.getByRole("heading", { level: 1 });
  const stories = [
    "Every outage leaves a trail.",
    "Checkout stopped answering.",
    "A deployment had just arrived.",
    "This workflow run made it.",
    "It began with a commit.",
    "It came first. That isn’t proof.",
    "Your turn."
  ];
  for (const stop of [1, 2, 3, 4, 5, 6, 7, 2, 6]) {
    await scrollToStop(page, stop);
    await expect
      .poll(() =>
        road(page)
          .locator("h2")
          .evaluateAll(
            (headings) =>
              headings
                .filter((heading) => {
                  const card = heading.closest("[class*=will-change]")!;
                  return getComputedStyle(card).translate === "none";
                })
                .map(({ textContent }) => textContent)
          )
      )
      .toEqual([stories[stop - 1]]);
  }
  await expect(
    printed(page, "It came first. That isn’t proof.")
  ).toContainText("Cause: not established");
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

test("the strip of times leads anywhere by mouse and keyboard", async ({
  page
}) => {
  test.slow();
  await stub(page, signedOut);
  await page.goto("/");
  await settled(page);

  await page.getByRole("button", { name: "Follow the receipt" }).click();
  await expect(printed(page, "Every outage leaves a trail.")).toHaveCSS(
    "translate",
    "none"
  );

  const strip = page.getByRole("navigation", { name: "Along the receipt" });
  const run = strip.getByRole("button", { name: "16:43, Deploy run started" });
  await run.click();
  await expect(run).toHaveAttribute("aria-current", "step");
  await expect(printed(page, "This workflow run made it.")).toHaveCSS(
    "translate",
    "none"
  );

  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(
    strip.getByRole("button", { name: "16:39, Commit 4f2c9d1" })
  ).toHaveAttribute("aria-current", "step");
  await expect(strip.locator("[aria-current]")).toHaveCount(1);
});

test("nothing is drawn on the road while nobody moves", async ({ page }) => {
  test.slow();
  await countFrames(page);
  await stub(page, signedOut);
  await page.goto("/");
  await settled(page);
  for (const stop of [0, 3, 6]) {
    await scrollToStop(page, stop);
    await expectRest(page);
  }
});

test("without 3D there is a picture of every stop", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "WebGL2RenderingContext");
  });
  await stub(page, signedOut);
  await page.goto("/");
  await expect(road(page).locator("canvas")).toHaveCount(0);

  const picture = road(page).locator("img").last();
  const seen = new Set<string | null>();
  for (let stop = 0; stop <= 7; stop += 1) {
    await scrollToStop(page, stop);
    await expect(async () => {
      const loaded = await picture.evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0
      );
      expect(loaded).toBe(true);
      const source = await picture.getAttribute("src");
      expect(seen.has(source)).toBe(false);
      seen.add(source);
    }).toPass({ timeout: 5_000 });
  }
  await page.getByRole("button", { name: "Roll it back" }).click();
  await expect(picture).toHaveAttribute("src", /7-closed/);
});

test("the road survives losing the graphics card halfway", async ({ page }) => {
  await stub(page, signedOut);
  await page.goto("/");
  await settled(page);
  test.skip(await drawsInSoftware(page), "There is no graphics card");

  await scrollToStop(page, 4);
  await road(page)
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) =>
      canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext()
    );
  await expect(road(page).locator("canvas")).toHaveCount(0);
  await expect(road(page).locator("img").last()).toHaveAttribute("src", /\/4-/);
});

test("an incident's receipt can be copied as text", async ({
  page,
  context
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await stub(
    page,
    replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
  );
  await page.goto(investigationPath);
  await page.getByRole("button", { name: "Copy as text" }).click();
  await expect(page.getByText("Receipt copied")).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/Cause +not established/);
});

for (const [width, height] of [
  [320, 640],
  [375, 620],
  [390, 700]
] as const) {
  test(`the headline and the button fit at ${width} by ${height}`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height });
    await stub(page, signedOut);
    await page.goto("/");
    const button = page
      .getByRole("main")
      .getByRole("button", { name: "Sign in with GitHub" })
      .first();
    await expect(button).toBeInViewport({ ratio: 1 });
    // Until the fonts arrive, the headline can take a line more.
    await page.evaluate(() => document.fonts.ready);
    // The printer stands below this, see the scene.
    const { y, height: tall } = (await button.boundingBox())!;
    expect(y + tall).toBeLessThanOrEqual(width < 360 ? 550 : 475);

    // No card covers the strip of times.
    for (const stop of [6, 7]) {
      await scrollToStop(page, stop);
      const card = printed(page, stop === 6 ? "It came first." : "Your turn.");
      await expect(card).toHaveCSS("translate", "none");
      const strip = (await page
        .getByRole("navigation", { name: "Along the receipt" })
        .boundingBox())!;
      const { y: top, height: long } = (await card.boundingBox())!;
      expect(top).toBeGreaterThanOrEqual(strip.y + strip.height);
      expect(top + long).toBeLessThanOrEqual(height);
    }
  });
}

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

const framesOf = (page: Page) =>
  page.evaluate(() => Number(document.documentElement.dataset.frames));

/** An open tab must not keep the graphics card busy. */
const expectRest = async (page: Page) => {
  await expect(async () => {
    const before = await framesOf(page);
    await page.waitForTimeout(400);
    expect(await framesOf(page)).toBe(before);
  }).toPass({ timeout: 25_000 });
};

const BEIGE = "rgb(232, 221, 195)";
const GREEN = "rgb(18, 55, 42)";

test("every area has the same colours, whatever its endpoints are doing", async ({
  page
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const [, , failing] = screens.find(([name]) => name === "failing workspace")!;
  await stub(page, failing);
  await page.goto(`/w/${WORKSPACE_ID}`);

  for (const name of ["Overview", "Incidents", "Endpoints", "GitHub"]) {
    const link = page
      .getByRole("navigation")
      .getByRole("link", { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator("body")).toHaveCSS("background-color", BEIGE);
    await expect(page.getByRole("banner")).toHaveCSS("background-color", GREEN);
  }
});

test("a failing endpoint says so in words, and in red", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const answers = (failed: boolean) =>
    replies({
      [`GET ${base}/endpoints`]: [
        200,
        { endpoints: [endpoint({}), endpoint({ id: 2, enabled: false })] }
      ],
      [`GET ${ENDPOINT}/health-history`]: [200, history([!failed, true])],
      [`GET ${base}/endpoints/2/health-history`]: [200, history([true])]
    });
  let api = answers(true);
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const [status, json] = api[
      `${request.method()} ${new URL(request.url()).pathname}`
    ] ?? [404, { error: "not_found" }];
    return route.fulfill({ status, json });
  });

  await page.goto(`/w/${WORKSPACE_ID}/endpoints`);
  const main = page.getByRole("main");
  await expect(main.getByText("1 of 2 is failing")).toHaveCSS(
    "color",
    "rgb(179, 32, 15)"
  );
  await expect(main.getByText("Failing", { exact: true })).toHaveCSS(
    "color",
    "rgb(179, 32, 15)"
  );

  api = answers(false);
  await page.reload();
  const healthy = main.getByText("Healthy", { exact: true });
  await expect(healthy).toBeVisible();
  // Green is the colour of the product, and never of health.
  await expect(healthy).toHaveCSS("color", "rgb(27, 36, 31)");
});

test("pointing at a link already fetches its page", async ({ page }) => {
  await stub(page, replies());
  await page.goto(`/w/${WORKSPACE_ID}/github`);
  await page.getByRole("heading", { level: 1, name: "GitHub" }).waitFor();

  const fetched = page.waitForRequest(
    (request) => new URL(request.url()).pathname === `${base}/incidents`
  );
  await page.getByRole("link", { name: "Incidents", exact: true }).hover();
  await fetched;
  await expect(page).toHaveURL(/github$/);
});

test("a sheet turns for the mouse, and is there at once for the keyboard", async ({
  page
}) => {
  await stub(
    page,
    replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
  );
  await page.goto(investigationPath);
  const evidence = page.getByRole("region", { name: "Selected evidence" });
  const old = evidence.locator("[inert]");
  const checks = page.getByRole("button", { name: /^Health checks/ });
  const deployment = page.getByRole("button", { name: /^Deployment to/ });

  // However fast somebody goes through them, one sheet is left.
  for (const row of [checks, deployment, checks, deployment]) await row.click();
  await expect(old).toHaveCount(0);
  await expect(checks).toHaveAttribute("aria-pressed", "false");

  await checks.focus();
  await page.keyboard.press("Enter");
  await expect(
    evidence.getByRole("heading", { name: "Health checks" })
  ).toBeVisible();
  // What is drawn on the old sheet may still move, but the sheet doesn't turn.
  const turning = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          ({ effect }) =>
            effect instanceof KeyframeEffect &&
            effect.target?.matches("#evidence-details [inert]")
        ).length
  );
  expect(turning).toBe(0);
  await expect(old).toHaveCount(0);
});

test("the overview draws its health checks, then rests", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await countFrames(page);
  await stub(page, replies());
  await page.goto("/");

  await expect(page.locator("main canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expectRest(page);
  expect(errors).toEqual([]);
});

for (const width of [375, 1280]) {
  test(`every deployment shows why it was ruled out at ${width} pixels`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await stub(
      page,
      replies({ [INVESTIGATION]: [200, { investigation: investigation() }] })
    );
    await page.goto(investigationPath);

    const decision = page.getByRole("region", { name: "How it was decided" });
    await expect(decision.getByText("Ruled out")).toHaveCount(2);
    await expect(
      decision.getByText(/^One fits, so it is linked/)
    ).toBeVisible();

    // The reason is on the closed tag, and every check is inside.
    const early = decision.getByRole("listitem").filter({
      has: page.locator("summary", { hasText: "19 min before" })
    });
    await expect(early.locator("summary")).toContainText("4 min too early");
    await expect(early.getByText("Right environment")).toBeHidden();
    await early.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(early.getByText("Right environment")).toBeVisible();
    await expect(early.locator("ol > li")).toHaveCount(7);
    await expect(early.getByText("Failed:")).toHaveCount(1);

    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const { violations } = await new AxeBuilder({ page })
        .include('[aria-labelledby="decision-title"]')
        .analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual(
        []
      );
    }
  });
}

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
  await expect(page.locator("main canvas")).toHaveCSS("opacity", "1", {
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

/** Without a graphics card, the ground is a still picture on purpose. */
const drawsInSoftware = (page: Page) =>
  page.evaluate(() => {
    const context = document.createElement("canvas").getContext("webgl2");
    const details = context?.getExtension("WEBGL_debug_renderer_info");
    return /swiftshader|llvmpipe|softpipe|basic render/i.test(
      String(details && context?.getParameter(details.UNMASKED_RENDERER_WEBGL))
    );
  });

test("a click on the ground makes a wave that ends", async ({ page }) => {
  test.skip(await drawsInSoftware(page), "There is no graphics card");
  await countFrames(page);
  await stub(page, replies());
  await page.goto("/");
  await expect(page.locator("main canvas")).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expectRest(page);
  const before = await framesOf(page);

  await page.mouse.click(400, 560);
  await page.waitForTimeout(500);
  expect(await framesOf(page)).toBeGreaterThan(before + 5);
  await expectRest(page);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`visitors can break a service and roll it back, motion: ${reducedMotion}`, async ({
    page
  }) => {
    // The demo takes its time, as real checks do.
    test.slow();
    const errors: string[] = [];
    page.on("pageerror", ({ message }) => errors.push(message));
    await page.emulateMedia({ reducedMotion });
    await countFrames(page);
    await stub(page, signedOut);
    await page.goto("/");

    await settled(page);
    await scrollToStop(page, 7);
    const status = road(page).getByRole("status");
    await expect(status).toHaveText(
      "Two failed checks in a row. That’s an incident."
    );
    const button = printed(page, "Your turn.").getByRole("button");
    await button.focus();

    // The button keeps its focus, so the same key does and undoes it. Presses
    // in between change nothing.
    for (const text of [
      "Two good checks in a row. Incident closed.",
      "Two failed checks in a row. That’s an incident."
    ]) {
      await page.keyboard.press("Enter");
      if (reducedMotion === "no-preference") await page.keyboard.press("Enter");
      await expect(status).toHaveText(text, { timeout: 20_000 });
    }
    // What is still inside the printer can't be read, and isn't there to be.
    const { violations } = await new AxeBuilder({ page })
      .include('[aria-label="How a receipt is read"]')
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
    await expectRest(page);
    expect(errors).toEqual([]);
  });
}

test("the stamp leaves its ink on the wall, then rests", async ({ page }) => {
  test.skip(await drawsInSoftware(page), "There is no graphics card");
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  await countFrames(page);
  await stub(page, signedOut);
  await page.goto("/");

  const stamp = page.getByRole("button", { name: "Stamp it" });
  await stamp.scrollIntoViewIfNeeded();
  await expect(page.locator("main canvas").last()).toHaveCSS("opacity", "1", {
    timeout: 20_000
  });
  await expectRest(page);

  await stamp.click();
  await expect(page.getByText("Stamped “Not established”")).toBeAttached();
  // One mark of ink; the town is drawn on a canvas as well.
  await expect(
    page
      .locator("main section")
      .filter({ hasText: "The receipt disagrees" })
      .locator("canvas.size-full")
  ).toHaveCount(1);

  // A click on the wall does the same, a click on a link doesn't.
  const wall = await page
    .getByRole("heading", { name: /The receipt disagrees/ })
    .boundingBox();
  await page.mouse.click(wall!.x + 4, wall!.y + wall!.height + 12);
  await expect(page.getByText("Stamped “Works on my machine”")).toBeAttached();
  await expectRest(page);
  expect(errors).toEqual([]);
});

const nothingYet = replies({
  [`GET ${base}/endpoints`]: [200, { endpoints: [] }],
  [`GET ${base}/incidents`]: [
    200,
    { incidents: [], page: { limit: 100, hasMore: false, nextCursor: null } }
  ],
  [`GET ${base}/github-app/repositories`]: [200, { installations: [] }]
});

test("a new workspace gets the guide once, beside the page", async ({
  page
}) => {
  await stub(page, nothingYet);
  await page.goto("/");

  const guide = page.getByRole("complementary", { name: "Guide" });
  const steps = guide.getByRole("region", { name: "What to do next" });
  await expect(steps.getByRole("listitem")).toHaveCount(3);
  await expect(steps.getByText(", done")).toHaveCount(0);

  // Nothing on the page is behind it.
  const content = (await page.locator("#content").boundingBox())!;
  expect(content.x + content.width).toBeLessThanOrEqual(
    (await guide.boundingBox())!.x
  );

  await steps.getByRole("button", { name: /Show me/ }).click();
  const add = page.getByRole("button", { name: "Add endpoint", exact: true });
  await expect(add).toBeFocused();
  await expect(add).toHaveAttribute("data-pointed", "");
  await expect(
    guide.getByRole("heading", { name: "Guide: Endpoints" })
  ).toBeVisible();

  // The page still works, and its dialog closes without closing the guide.
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add an endpoint" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await guide.getByRole("button", { name: "Close the guide" }).click();
  await expect(guide).toHaveCount(0);
  await page.reload();
  await expect(add).toBeVisible();
  await expect(guide).toHaveCount(0);

  // It comes back when asked, and leaves by keyboard.
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await expect(
    guide.getByRole("heading", { name: "Guide: Endpoints" })
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  await page.getByRole("button", { name: /Account and theme/ }).click();
  await page.getByRole("menuitem", { name: "Open the guide" }).click();
  await expect(guide).toBeVisible();
});

test("the guide never opens by itself in a workspace that is in use", async ({
  page
}) => {
  await stub(page, worstCase);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 2, name: "Health" })
  ).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Guide" })).toHaveCount(
    0
  );
});

const unlinked = {
  [`GET ${base}/endpoints`]: [200, { endpoints: [endpoint()] }]
} satisfies Replies;
for (const [step, api, path, target] of [
  [
    "connecting GitHub",
    { ...unlinked, [`GET ${base}/github-app/repositories`]: [200, { installations: [] }] },
    /\/github$/,
    "Connect GitHub"
  ],
  ["linking", unlinked, /\/endpoints\/1$/, "Choose source"]
] satisfies Array<[string, Replies, RegExp, string]>) {
  for (const width of [375, 1440]) {
    test(`the guide shows where ${step} is done at ${width} pixels`, async ({
      page
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await stub(page, replies(api));
      await page.goto(`/w/${WORKSPACE_ID}/incidents`);
      await page.getByRole("button", { name: "Guide", exact: true }).click();
      await page.getByRole("button", { name: /Show me/ }).click();

      const button = page.getByRole("button", { name: target, exact: true });
      await expect(page).toHaveURL(path);
      await expect(button).toHaveAttribute("data-pointed", "");
      await expect(button).toBeFocused();
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }
}

const guided: Array<[string, string, Replies]> = [
  "failing workspace",
  "incident list",
  "investigation",
  "endpoint list",
  "endpoint",
  "GitHub"
].map((wanted) => {
  const [name, path, api] = screens.find(([name]) => name === wanted)!;
  return [name, path, api];
});
for (const [name, path, api] of guided) {
  for (const width of [375, 1440]) {
    test(`the guide explains the ${name} at ${width} pixels`, async ({
      page
    }) => {
      test.slow();
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await stub(page, api);
      await page.goto(path);
      const open = page.getByRole("button", { name: "Guide", exact: true });
      await open.click();

      const guide = page.getByLabel(/^Guide/).filter({
        has: page.getByRole("region", { name: "On this page" })
      });
      const parts = guide
        .getByRole("region", { name: "On this page" })
        .getByRole("button");
      await expect(parts.nth(1)).toBeVisible();
      await page.waitForLoadState("networkidle");

      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual(
        []
      );

      // Every number in the guide leads to that number on the page.
      const count = await parts.count();
      for (let index = 0; index < count; index++) {
        if (width < 1280 && index > 0) await open.click();
        await parts.nth(index).click();
        const pointed = page.locator(`[data-pointed="${index + 1}"]`);
        await expect(pointed).toHaveCount(1);
        await expect(pointed).toBeInViewport();
        await expect(pointed).toBeFocused();
      }
    });
  }
}

test("the case file opens when it is reached by keyboard", async ({ page }) => {
  await stub(page, signedOut);
  await page.goto("/");

  const file = page.locator("#example");
  await expect(file.locator(".folder-cover")).not.toHaveClass(/is-open/);
  await file.getByRole("button").first().focus();
  await expect(file.locator(".folder-cover")).toHaveClass(/is-open/);
});
