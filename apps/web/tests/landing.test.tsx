import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { createAppRouter } from "../src/app/router";
import { EXCHANGES, MY_MACHINE, sentence } from "../src/pages/landing/excuses";
import letters from "../src/pages/landing/letters.json";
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
    name: "Every outage leaves a trail."
  });
  const chapters = screen.getAllByRole("heading").map((node) => node.textContent);
  expect(chapters).toEqual(
    expect.arrayContaining(["A commit.", "A deployment.", "Then it broke."])
  );

  // The scene can only draw the letters that were baked for it.
  const available = new Set([...Object.keys(letters.glyphs), " "]);
  const spoken = [
    MY_MACHINE,
    ...EXCHANGES.flatMap(({ excuse, reply }) => [excuse, reply])
  ].flatMap(({ wide, tall }) => [wide.join(" "), tall.join(" ")]);
  for (const text of [...chapters.slice(0, 5), ...spoken]) {
    expect([...text!].filter((letter) => !available.has(letter))).toEqual([]);
  }
});

it("answers each excuse on the sign-in page, then starts over", async () => {
  const user = userEvent.setup();
  open(signedOut, "/sign-in?expired=true");

  await screen.findByRole("heading", {
    level: 1,
    name: "Sign in to see what changed"
  });
  expect(screen.getByRole("status")).toHaveTextContent("Your session ended.");

  for (const { excuse, reply } of [...EXCHANGES, EXCHANGES[0]!]) {
    expect(screen.getByText(`“${sentence(excuse)}”`)).toBeInTheDocument();
    expect(screen.getByText(sentence(reply))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try another excuse" }));
  }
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
