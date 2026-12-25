import "@testing-library/jest-dom/vitest";

import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no matchMedia. The theme module reads it on import.
// Not vi.stubGlobal, which tests undo when they restore fetch.
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {}
  }) as unknown as MediaQueryList;
window.scrollTo = () => {};
// jsdom draws nothing and has no sizes to observe.
HTMLCanvasElement.prototype.getContext = () => null;
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// The first test to open a page also waits for its code to load.
configure({ asyncUtilTimeout: 12_000 });

afterEach(cleanup);
