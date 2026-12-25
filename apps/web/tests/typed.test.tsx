import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { remark } from "../src/pages/overview-model";
import { Typed, TypedLoop } from "../src/ui/typed";
import { endpoint } from "./fixtures";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const letters = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[aria-hidden].typed")!;
const pass = (milliseconds: number) =>
  act(() => vi.advanceTimersByTime(milliseconds));

test("a typed line is whole for screen readers before it is typed", () => {
  const { container } = render(<Typed text="Timestamps don’t." delay={500} />);

  expect(screen.getByText("Timestamps don’t.")).toBeInTheDocument();
  expect(letters(container)).not.toHaveAttribute("data-shown");
  pass(500);
  expect(letters(container)).toHaveAttribute("data-shown");
});

test("lines are typed and erased in turn, and a pause keeps one whole", () => {
  const { container } = render(<TypedLoop lines={["First.", "Second."]} />);

  pass(60);
  expect(letters(container)).toHaveTextContent("First.");
  expect(letters(container)).toHaveAttribute("data-shown");

  pass(3000);
  expect(letters(container)).not.toHaveAttribute("data-shown");
  pass(400);
  pass(60);
  expect(letters(container)).toHaveTextContent("Second.");

  fireEvent.click(
    screen.getByRole("button", { name: "Pause the changing line" })
  );
  pass(60_000);
  expect(letters(container)).toHaveTextContent("Second.");
  expect(letters(container)).toHaveAttribute("data-shown");
});

test("the overview never jokes about an open incident", () => {
  const lane = (state: "failing" | "quiet") => ({
    state,
    title: "",
    detail: ""
  });

  expect(remark(undefined, lane("quiet"))).toBeNull();
  expect(remark([endpoint()], lane("failing"))).toMatch(/what arrived last/);
  expect(remark([], lane("quiet"))).toMatch(/Nothing to watch/);
  expect(remark([endpoint({ enabled: false })], lane("quiet"))).toMatch(
    /paused/
  );
  expect(remark([endpoint()], lane("quiet"))).toMatch(/No open incidents/);
});
