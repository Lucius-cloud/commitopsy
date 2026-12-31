/** What a receipt says, line by line. Drawn as text, and on the 3D paper. */
export type ReceiptLine =
  | { kind: "title"; text: string }
  | { kind: "center"; text: string }
  | { kind: "rule" }
  | {
      kind: "item";
      left: string;
      right?: string;
      /** Printed below it, indented. */
      note?: string;
      /** Crossed out, because nothing recorded supports it. */
      void?: boolean;
      strong?: boolean;
    }
  | { kind: "total"; left: string; right: string }
  | { kind: "bars"; value: string }
  | { kind: "space" };

/** Characters across the paper, as on an 80 mm till roll. */
export const COLUMNS = 34;

/*
 * Code 39, which any scanner reads. Each character is five bars and four
 * spaces, and a 1 is a wide one.
 */
const CODE_39: Record<string, string> = {
  "0": "000110100",
  "1": "100100001",
  "2": "001100001",
  "3": "101100000",
  "4": "000110001",
  "5": "100110000",
  "6": "001110000",
  "7": "000100101",
  "8": "100100100",
  "9": "001100100",
  A: "100001001",
  B: "001001001",
  C: "101001000",
  D: "000011001",
  E: "100011000",
  F: "001011000",
  "*": "010010100"
};
const WIDE = 2.5;

export interface Bars {
  width: number;
  bars: Array<{ x: number; width: number }>;
}

/** A barcode for a commit or a number. Leaves out anything else. */
export function barcode(value: string): Bars {
  const bars: Bars["bars"] = [];
  let x = 0;

  for (const character of `*${value.toUpperCase()}*`) {
    const pattern = CODE_39[character];
    if (!pattern) continue;
    [...pattern].forEach((wide, index) => {
      const width = wide === "1" ? WIDE : 1;
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    });
    x += 1;
  }
  return { width: x - 1, bars };
}

/** The same receipt as plain text, to paste into a chat or a ticket. */
export function toText(lines: ReceiptLine[]): string {
  const cut = (text: string, room: number) =>
    text.length > room ? `${text.slice(0, room - 1)}…` : text;
  const center = (text: string) =>
    " ".repeat(Math.max(0, Math.floor((COLUMNS - text.length) / 2))) + text;
  const row = (left: string, right = "") =>
    right
      ? cut(left, COLUMNS - right.length - 1).padEnd(COLUMNS - right.length) +
        right
      : cut(left, COLUMNS);

  return lines
    .flatMap((line) => {
      switch (line.kind) {
        case "title":
        case "center":
          return center(cut(line.text, COLUMNS));
        case "rule":
          return "-".repeat(COLUMNS);
        case "item":
          return [
            row(line.left, line.right),
            ...(line.note ? [`  ${cut(line.note, COLUMNS - 2)}`] : [])
          ];
        case "total":
          return row(line.left, line.right);
        case "space":
          return "";
        case "bars":
          return [];
      }
    })
    .join("\n");
}
