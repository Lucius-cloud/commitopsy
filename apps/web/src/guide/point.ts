/** How long a loading page may take, and how long the outline stays. */
const PATIENCE = 8000;
const SHOWN = 12_000;

/** A part of the page, if it is on show. For a heading, its whole section. */
export function find(at: string): HTMLElement | null {
  const found = document
    .getElementById("content")
    ?.querySelector<HTMLElement>(at);
  if (!found || found.getClientRects().length === 0) return null;
  return found.closest("h2") ? (found.closest("section") ?? found) : found;
}

let stop = () => {};

/**
 * Brings a part of the page into view and outlines it, with its number from
 * the guide. Waits for it if the page is still loading.
 */
export function pointAt(
  at: string,
  { number, otherwise }: { number?: number; otherwise?: string } = {}
) {
  stop();
  const content = document.getElementById("content");
  if (!content) return;

  let shown: HTMLElement | null = null;
  const look = (settle = false) => {
    // A page on its way out can still hold something that looks the same.
    if (shown?.isConnected) return;
    const found = find(at) ?? (settle && otherwise ? find(otherwise) : null);
    if (found) {
      shown = found;
      outline(found, number);
    }
  };

  const observer = new MutationObserver(() => look());
  observer.observe(content, { childList: true, subtree: true });
  const settling = window.setTimeout(() => look(true), PATIENCE / 4);
  const ending = window.setTimeout(() => stop(), SHOWN);

  // What loads above it pushes it away, so it is followed until the page has
  // settled, or until somebody scrolls or presses something.
  const hands = new AbortController();
  const following = window.setInterval(() => {
    if (shown?.isConnected && !inView(shown)) bring(shown);
  }, 300);
  const letGo = () => {
    window.clearInterval(following);
    hands.abort();
  };
  const settled = window.setTimeout(letGo, PATIENCE);
  for (const sign of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    window.addEventListener(sign, letGo, {
      passive: true,
      signal: hands.signal
    });
  }

  stop = () => {
    observer.disconnect();
    letGo();
    window.clearTimeout(settled);
    window.clearTimeout(settling);
    window.clearTimeout(ending);
    shown?.removeAttribute("data-pointed");
    stop = () => {};
  };
  look();
}

const isTall = (element: HTMLElement) =>
  element.offsetHeight > window.innerHeight * 0.7;

function inView(element: HTMLElement) {
  const { top, bottom } = element.getBoundingClientRect();
  return (
    top >= 0 && (isTall(element) ? top : bottom) <= window.innerHeight * 0.95
  );
}

function bring(element: HTMLElement) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({
    behavior: still ? "auto" : "smooth",
    block: isTall(element) ? "start" : "center"
  });
}

function outline(element: HTMLElement, number: number | undefined) {
  element.dataset.pointed = number ? String(number) : "";
  bring(element);

  // Keyboard and screen reader users go along.
  if (!element.matches("a, button")) {
    element.tabIndex = -1;
    element.addEventListener(
      "blur",
      () => element.removeAttribute("tabindex"),
      { once: true }
    );
  }
  element.focus({ preventScroll: true });
}
