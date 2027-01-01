import { createMoth, SIZE, type Pose } from "./moth";

export type Side = "left" | "right" | "below";
export interface Stop {
  says: string;
  /** Where its note goes, seen from the moth. */
  side: Side;
}
export interface Flight {
  /** On to the next place on the page, or a turn in the air on the last. */
  next(): void;
  greet(): void;
  dispose(): void;
}

const EDGE = 42;
/** What a note needs beside the moth. */
const NOTE = 320;
/** Breathing while nobody does anything ends after a few times. */
const MOST_BREATHS = 4;
const { min, max, hypot, sin, PI } = Math;
const clamp = (value: number, low: number, high: number) =>
  min(max(value, low), high);
const ease = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/**
 * Flies a moth between the perches on a page. It picks whichever is in view,
 * or the one that just appeared or has something new to say.
 */
export function startFlight(
  body: HTMLElement,
  canvas: HTMLCanvasElement,
  {
    still,
    onLand,
    onLeave
  }: {
    /** For people who avoid motion it is simply there. */
    still: boolean;
    onLand: (stop: Stop) => void;
    onLeave: () => void;
  }
): Flight {
  const moth = createMoth(canvas);
  const listeners = new AbortController();
  const { signal } = listeners;

  // In pixels from the top left of the page, so it scrolls along by itself.
  let x = -SIZE;
  let y = 0;
  let perch: HTMLElement | null = null;
  let trip: {
    fromX: number;
    fromY: number;
    time: number;
    lasts: number;
    bend: number;
    loop: boolean;
  } | null = null;
  let beating = 0;
  let frame = 0;
  let before = 0;
  let trips = 0;

  const placeOf = (element: HTMLElement) => {
    const { left, top } = element.getBoundingClientRect();
    return {
      x: clamp(left, EDGE, document.documentElement.clientWidth - EDGE),
      y: top
    };
  };
  /** What sticks to the screen takes the moth along, without trembling. */
  const sticks = () => !trip && perch?.dataset.sticks !== undefined;
  const move = () => {
    const stuck = sticks();
    body.style.position = stuck ? "fixed" : "absolute";
    body.style.transform = `translate3d(${x - SIZE / 2}px, ${
      y - SIZE / 2 - (stuck ? window.scrollY : 0)
    }px, 0)`;
  };

  const tick = (now: number) => {
    const delta = min((now - before) / 1000, 0.05);
    before = now;
    const pose: Pose = {
      flying: false,
      speedX: 0,
      speedY: 0,
      beating: beating > 0
    };
    beating = max(beating - delta, 0);

    if (trip && perch) {
      trip.time += delta;
      const t = clamp(trip.time / trip.lasts, 0, 1);
      const to = placeOf(perch);
      const toY = to.y + window.scrollY;
      const along = ease(t);
      const arch = sin(PI * t);
      const wasX = x;
      const wasY = y;
      const wobble = sin(trip.time * 11) * 16 + sin(trip.time * 17) * 7;
      x =
        trip.fromX +
        (to.x - trip.fromX) * along +
        (trip.loop ? sin(2 * PI * t) * 90 : wobble * arch);
      y =
        trip.fromY +
        (toY - trip.fromY) * along -
        arch * trip.bend +
        wobble * 0.5 * arch;
      x = clamp(x, EDGE, document.documentElement.clientWidth - EDGE);
      pose.flying = t < 0.94;
      pose.speedX = (x - wasX) / max(delta, 0.001);
      pose.speedY = (y - wasY) / max(delta, 0.001);
      if (t === 1) land();
      move();
    }

    const done = moth.step(delta, pose);
    moth.draw();
    frame = done && !trip ? 0 : requestAnimationFrame(tick);
  };
  const wake = () => {
    if (frame || document.hidden) return;
    before = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const land = () => {
    trip = null;
    if (!perch) return;
    const { x: left } = placeOf(perch);
    onLand({
      says: perch.dataset.perch ?? "",
      side:
        (perch.dataset.note as Side | undefined) ??
        (left + NOTE > document.documentElement.clientWidth ? "left" : "right")
    });
  };

  const fly = (to: HTMLElement, loop = false) => {
    perch = to;
    const goal = placeOf(to);
    if (still) {
      x = goal.x;
      y = goal.y + window.scrollY;
      land();
      move();
      moth.draw();
      return;
    }
    onLeave();
    // From far away it comes in over the nearest edge of the screen.
    const top = window.scrollY - SIZE / 2;
    const bottom = window.scrollY + window.innerHeight + SIZE / 2;
    y = clamp(y, top, bottom);
    if (trips === 0) {
      x = document.documentElement.clientWidth + SIZE / 2;
      y = goal.y + window.scrollY - 160;
    }
    trips += 1;
    const far = hypot(goal.x - x, goal.y + window.scrollY - y);
    trip = {
      fromX: x,
      fromY: y,
      time: 0,
      lasts: loop ? 1.1 : clamp(far / 620, 0.75, 1.7),
      bend: loop ? 90 : min(far * 0.16, 70),
      loop
    };
    wake();
  };

  // ---------------------------------------------------------------------------
  // Where to go
  // ---------------------------------------------------------------------------

  const perches = () =>
    [...document.querySelectorAll<HTMLElement>("[data-perch]")].filter(
      (element) =>
        element.checkVisibility?.({
          opacityProperty: true,
          visibilityProperty: true
        }) ?? true
    );
  const away = (element: HTMLElement) =>
    Math.abs(element.getBoundingClientRect().top / window.innerHeight - 0.42);
  const inView = (element: HTMLElement) => away(element) < 0.42;

  const choose = (news: HTMLElement | null = null) => {
    if (document.querySelector('[role="dialog"]')) return;
    const all = perches();
    if (news && all.includes(news) && inView(news)) {
      fly(news);
      return;
    }
    if (perch?.isConnected && all.includes(perch) && inView(perch)) {
      // Its place may have moved, when something above it grew.
      const { x: left, y: top } = placeOf(perch);
      const off = hypot(left - x, top + window.scrollY - y);
      if (!trip && off > 1) {
        if (off > 60 && !sticks()) fly(perch);
        else {
          x = left;
          y = top + window.scrollY;
          move();
        }
      }
      return;
    }
    const [nearest] = all.filter(inView).sort((a, b) => away(a) - away(b));
    if (nearest) fly(nearest);
  };

  let waiting = 0;
  let news: HTMLElement | null = null;
  const settle = (wait: number) => {
    window.clearTimeout(waiting);
    waiting = window.setTimeout(() => {
      choose(news);
      news = null;
    }, wait);
  };
  window.addEventListener("scroll", () => settle(160), {
    passive: true,
    signal
  });
  window.addEventListener("resize", () => settle(160), { signal });
  const changes = new MutationObserver((records) => {
    for (const { type, target, addedNodes } of records) {
      if (type === "attributes") news = target as HTMLElement;
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        news = node.matches("[data-perch]")
          ? node
          : (node.querySelector<HTMLElement>("[data-perch]") ?? news);
      }
    }
    settle(120);
  });
  const root = body.ownerDocument.getElementById("content") ?? document.body;
  changes.observe(root.tagName === "MAIN" ? root : document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-perch"]
  });

  // ---------------------------------------------------------------------------
  // Signs of life
  // ---------------------------------------------------------------------------

  let breaths = 0;
  let breathing = 0;
  if (!still) {
    window.addEventListener(
      "pointermove",
      ({ clientX, clientY, pointerType }) => {
        breaths = 0;
        if (pointerType !== "mouse" || trip) return;
        const left = clientX - x;
        const top = y - window.scrollY - clientY;
        const reach = max(hypot(left, top), 60);
        moth.look(left / reach, top / reach);
        wake();
      },
      { passive: true, signal }
    );
    breathing = window.setInterval(() => {
      if (trip || document.hidden || !perch || !inView(perch)) return;
      if (breaths >= MOST_BREATHS) return;
      breaths += 1;
      beating = 0.7;
      wake();
    }, 7000);
  }
  settle(still ? 0 : 500);

  return {
    next: () => {
      const all = perches();
      const following = all[all.indexOf(perch!) + 1];
      if (!following) {
        if (perch) fly(perch, !still);
        return;
      }
      const { top } = following.getBoundingClientRect();
      window.scrollTo({
        top: window.scrollY + top - window.innerHeight * 0.42,
        behavior: still ? "instant" : "smooth"
      });
      if (inView(following)) fly(following);
    },
    greet: () => {
      if (still || trip) return;
      beating = 0.7;
      wake();
    },
    dispose: () => {
      listeners.abort();
      changes.disconnect();
      window.clearTimeout(waiting);
      window.clearInterval(breathing);
      cancelAnimationFrame(frame);
      moth.dispose();
    }
  };
}
