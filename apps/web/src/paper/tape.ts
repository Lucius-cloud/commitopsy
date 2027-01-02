/*
 * The paper of a chart recorder, such as the ones that listen for earthquakes.
 * Every check of a service moves the needle once. The rule for incidents is
 * the real one: two failed checks in a row open one, two healthy ones close it.
 */

export type Phase =
  | "quiet"
  | "deployed"
  | "failing"
  | "open"
  | "rolled-back"
  | "recovering"
  | "closed";

/** Phases that wait for the next check, rather than for a person. */
export const isMoving = (phase: Phase) =>
  !["quiet", "open", "closed"].includes(phase);

interface Check {
  at: number;
  healthy: boolean;
}

interface Mark {
  at: number;
  text: string;
  tone: "trail" | "fail" | "plain";
}

/** Seconds of paper between checks. */
export const BEAT = 1.1;
const STEP = 1 / 120;
/** Seconds that are kept. More than the widest screen shows. */
const KEPT = 24;

const bell = (from: number, middle: number, width: number) =>
  Math.exp(-(((from - middle) / width) ** 2));

/** Where the needle is, from -1 to 1, this long after a check. */
function needle({ at, healthy }: Check, time: number) {
  const since = time - at;
  const tremble = 0.014 * Math.sin(time * 31) + 0.01 * Math.sin(time * 53);

  if (healthy) {
    // No two answers take exactly as long.
    const slow = 0.34 + 0.1 * Math.sin(at * 7.3);
    return (
      slow * bell(since, 0.13, 0.045) - 0.16 * bell(since, 0.24, 0.05) + tremble
    );
  }
  const swing =
    Math.sin(since * 41 + at) * 0.72 * Math.exp(-since * 0.9) +
    Math.sin(since * 67) * 0.4 * Math.exp(-since * 0.5) +
    Math.sin(since * 23 + at * 3) * 0.18;
  return Math.max(-0.92, Math.min(0.92, swing * Math.min(since * 14, 1)));
}

export class Tape {
  time = 0;
  phase: Phase = "quiet";
  /** One for every `STEP`, the newest last. */
  readonly samples: Array<{ value: number; healthy: boolean }> = [];
  checks: Check[] = [{ at: -BEAT, healthy: true }];
  marks: Mark[] = [];
  private healthy = true;
  private changesAt = Infinity;

  constructor(private readonly onPhase: (phase: Phase) => void = () => {}) {
    // It has been listening for a while.
    this.step(KEPT);
  }

  deploy() {
    if (this.phase !== "quiet" && this.phase !== "closed") return;
    this.mark("Deployed", "trail");
    this.changeTo(false, "deployed");
  }

  rollBack() {
    if (this.phase !== "open") return;
    this.mark("Rolled back", "trail");
    this.changeTo(true, "rolled-back");
  }

  step(seconds: number) {
    const until = this.time + seconds;
    while (this.time + STEP <= until + 1e-9) {
      this.time += STEP;
      if (this.time - this.checks.at(-1)!.at >= BEAT) this.check();
      const last = this.checks.at(-1)!;
      this.samples.push({
        value: needle(last, this.time),
        healthy: last.healthy
      });
    }
    const oldest = this.time - KEPT;
    this.samples.splice(0, this.samples.length - Math.round(KEPT / STEP));
    this.checks = this.checks.filter(({ at }) => at >= oldest);
    this.marks = this.marks.filter(({ at }) => at >= oldest - 2);
  }

  private changeTo(healthy: boolean, phase: Phase) {
    // One more ordinary check passes before anything shows.
    this.changesAt = this.time + BEAT;
    this.healthy = healthy;
    this.enter(phase);
  }

  private check() {
    const before = this.checks.at(-1)!.healthy;
    const healthy = this.time >= this.changesAt ? this.healthy : before;
    this.checks.push({ at: this.time, healthy });
    if (this.time < this.changesAt) return;

    switch (this.phase) {
      case "deployed":
        return this.enter("failing");
      case "failing":
        this.mark("Incident opened", "fail");
        return this.enter("open");
      case "rolled-back":
        return this.enter("recovering");
      case "recovering":
        this.mark("Incident closed", "plain");
        return this.enter("closed");
    }
  }

  private mark(text: string, tone: Mark["tone"]) {
    this.marks.push({ at: this.time, text, tone });
  }

  private enter(phase: Phase) {
    this.phase = phase;
    this.onPhase(phase);
  }
}

const PAPER = "#fbf8ef";
const GRID = "#e0d2ab";
const INK = "#12372a";
const TONES = { trail: "#1a4fc4", fail: "#b3200f", plain: INK };

export interface TapeView {
  /** CSS pixels. */
  width: number;
  height: number;
  /** Where the needle writes, from the left. Paper beyond it is blank. */
  needle: number;
  /** Pixels of paper for a second. */
  speed: number;
  /** Canvas pixels for a CSS pixel. */
  density: number;
}

/** Draws the part of the tape that is in view. */
export function paintTape(
  context: CanvasRenderingContext2D,
  tape: Tape,
  { width, height, needle, speed, density }: TapeView
) {
  const unit = height / 200;
  const place = (at: number) => needle - (tape.time - at) * speed;
  const level = (value: number) => height * (0.5 - value * 0.33);

  context.setTransform(density, 0, 0, density, 0, 0);
  context.globalCompositeOperation = "source-over";
  context.fillStyle = PAPER;
  context.fillRect(0, 0, width, height);

  // The grid is printed on the paper, so it travels along.
  const cell = (speed * BEAT) / 10;
  const travel = (tape.time * speed) % (cell * 5);
  context.strokeStyle = GRID;
  for (const [every, line] of [
    [cell, 0.5],
    [cell * 5, 1.25]
  ] as const) {
    context.lineWidth = line * unit;
    context.beginPath();
    for (
      let x = ((needle - travel) % every) - every;
      x < width + every;
      x += every
    ) {
      context.moveTo(x, 0);
      context.lineTo(x, height);
    }
    for (let y = height / 2; y < height; y += every) {
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.moveTo(0, height - y);
      context.lineTo(width, height - y);
    }
    context.stroke();
  }

  for (const { at, text, tone } of tape.marks) {
    const x = place(at);
    if (x < -300 || x > width) continue;
    const size = 15 * unit;
    context.font = `${size}px "Departure Mono", monospace`;
    const wide = context.measureText(text).width + size * 1.2;
    const y = tone === "trail" ? height * 0.12 : height * 0.8;
    context.fillStyle = context.strokeStyle = TONES[tone];
    context.lineWidth = 2 * unit;
    context.beginPath();
    context.moveTo(x, height * 0.1);
    context.lineTo(x, height * 0.9);
    context.stroke();
    // It hangs to the left, where the needle has already been.
    context.fillRect(x - wide, y, wide, size * 1.6);
    context.fillStyle = "#ffffff";
    context.textBaseline = "middle";
    context.textAlign = "left";
    context.fillText(text, x - wide + size * 0.6, y + size * 0.84);
  }

  context.lineJoin = context.lineCap = "round";
  context.lineWidth = 2.25 * unit;
  const { samples } = tape;
  const first = Math.max(0, samples.length - Math.ceil(needle / speed / STEP));
  for (let index = first; index < samples.length;) {
    const { healthy } = samples[index]!;
    context.strokeStyle = healthy ? INK : TONES.fail;
    context.beginPath();
    for (let start = index; index < samples.length; index += 1) {
      const sample = samples[index]!;
      const x = needle - (samples.length - 1 - index) * STEP * speed;
      if (index === start) context.moveTo(x, level(sample.value));
      else context.lineTo(x, level(sample.value));
      if (sample.healthy !== healthy) break;
    }
    context.stroke();
  }

  // Holes for the wheels that pull the paper.
  context.globalCompositeOperation = "destination-out";
  const gap = cell * 2.5;
  context.beginPath();
  for (
    let x = ((needle - tape.time * speed) % gap) - gap / 2;
    x < width + gap;
    x += gap
  ) {
    for (const y of [height * 0.045, height * 0.955]) {
      context.moveTo(x + 3.6 * unit, y);
      context.arc(x, y, 3.6 * unit, 0, Math.PI * 2);
    }
  }
  context.fill();
  context.globalCompositeOperation = "source-over";
}
