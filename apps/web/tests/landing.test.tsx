import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { createAppRouter } from "../src/app/router";
import { signedOut, type Replies } from "./fixtures";

const SIGN_IN = "POST /api/auth/sign-in/social";

function open(api: Replies, path = "/") {
  const sent: unknown[] = [];

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url}`;
    if (key === SIGN_IN) sent.push(JSON.parse(String(init.body)));
    const [status, body] = api[key] ?? [404, { error: "not_found" }];
    return Response.json(body, { status });
  });
  render(
    <RouterProvider
      router={createAppRouter(createMemoryHistory({ initialEntries: [path] }))}
    />
  );
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

// jsdom has no WebGL, so these also cover browsers without it.
it("shows the whole story to signed-out visitors without WebGL", async () => {
  open(signedOut);

  await screen.findByRole("heading", {
    level: 1,
    name: "Production broke. We kept the receipts."
  });
  expect(
    screen.getAllByRole("heading").map((node) => node.textContent)
  ).toEqual(
    expect.arrayContaining([
      "Checkout stopped answering.",
      "It began with a commit.",
      "It came first. That isn’t proof."
    ])
  );
});

it("keeps sign-in to one step and says why it was needed", async () => {
  open(signedOut, "/sign-in?expired=true");

  await screen.findByRole("heading", { level: 1, name: "Sign in" });
  expect(screen.getByRole("status")).toHaveTextContent("Your session ended.");
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

it("starts GitHub sign-in and explains a failure", async () => {
  const user = userEvent.setup();
  const sent = open({ ...signedOut, [SIGN_IN]: [500, { error: "x" }] });

  const [button] = await screen.findAllByRole("button", {
    name: "Sign in with GitHub"
  });
  await user.click(button!);

  await screen.findByText(/went wrong|try again/i);
  expect(sent).toEqual([
    { provider: "github", callbackURL: "/", errorCallbackURL: "/sign-in" }
  ]);
});

it("lets every suspect be accused and never convicts one", async () => {
  const user = userEvent.setup();
  open(signedOut);

  const suspects = await screen.findAllByRole("button", { name: /^Question / });
  expect(suspects).toHaveLength(5);

  for (const suspect of suspects) {
    await user.click(suspect);
    expect(suspect).toHaveAttribute("aria-pressed", "true");
    const statement = within(
      screen.getByRole("region", { name: "Who broke checkout?" })
    ).getByRole("status");
    expect(statement).toHaveTextContent("On record:");
    expect(statement).not.toHaveTextContent("Not established");

    await user.click(screen.getByRole("button", { name: /^Accuse / }));
    expect(statement).toHaveTextContent("Not established");
  }
});

it("stamps a different excuse each time and says which", async () => {
  const user = userEvent.setup();
  open(signedOut);

  const button = await screen.findByRole("button", { name: "Stamp it" });
  const said = [];
  for (let press = 0; press < 3; press += 1) {
    await user.click(button);
    said.push(screen.getByText(/^Stamped/).textContent);
  }
  expect(said).toEqual([
    "Stamped “Not established”",
    "Stamped “Works on my machine”",
    "Stamped “Not my commit”"
  ]);
});

it("lets visitors break a made-up service without WebGL", async () => {
  const user = userEvent.setup();
  open(signedOut);

  const road = await screen.findByRole("region", {
    name: "How a receipt is read"
  });
  const status = within(road).getByRole("status");
  expect(status).toHaveTextContent("That’s an incident.");

  for (let round = 0; round < 2; round += 1) {
    await user.click(
      within(road).getByRole("button", { name: "Roll it back" })
    );
    await within(road).findByRole("button", { name: "Deploy on a Friday" });
    expect(status).toHaveTextContent("Incident closed.");

    await user.click(
      within(road).getByRole("button", { name: "Deploy on a Friday" })
    );
    await within(road).findByRole("button", { name: "Roll it back" });
    expect(status).toHaveTextContent("That’s an incident.");
  }
});
