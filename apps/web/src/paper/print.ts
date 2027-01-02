import { barcode, COLUMNS, type ReceiptLine } from "./lines";

/** Where a line ended up, from 0 at the top of the paper to 1 at the bottom. */
export interface Printed {
  from: number;
  to: number;
}

const WIDTH = 1024;
const MARGIN = 84;
const PAPER = "#fbf8ef";
const PRINT = "#1b241f";
export const TEETH = 34;
const TOOTH = 14;
/** Blank paper after the last line, which rolls up. */
const TAIL = 330;

/** Prints a receipt on a canvas, for paper that bends. */
export async function printReceipt(lines: ReceiptLine[], tail = TAIL) {
  await document.fonts.load('40px "Departure Mono"');

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const font = (size: number) => `${size}px "Departure Mono", monospace`;
  context.font = font(100);
  const size =
    ((WIDTH - MARGIN * 2) / COLUMNS / context.measureText("0").width) * 100;
  const row = size * 1.55;

  const tall = (line: ReceiptLine) => {
    switch (line.kind) {
      case "title":
        return row * 1.9;
      case "item":
        return row * (line.note ? 2.25 : 1.25);
      case "total":
        return row * 1.6;
      case "bars":
        return row * 3;
      case "rule":
      case "space":
      case "center":
        return row;
    }
  };

  canvas.width = WIDTH;
  canvas.height = Math.ceil(
    MARGIN + lines.reduce((sum, line) => sum + tall(line), 0) + tail
  );
  context.fillStyle = PAPER;
  context.fillRect(0, 0, WIDTH, canvas.height);
  context.fillStyle = PRINT;
  context.strokeStyle = PRINT;
  context.textBaseline = "middle";

  const right = WIDTH - MARGIN;
  const write = (
    text: string,
    x: number,
    y: number,
    align: CanvasTextAlign = "left",
    scale = 1
  ) => {
    context.font = font(size * scale);
    context.textAlign = align;
    context.fillText(text, x, y);
    // Heat spreads a little in thermal paper.
    context.lineWidth = 1.4;
    context.strokeText(text, x, y);
  };

  let y = MARGIN;
  const printed = lines.map((line): Printed => {
    const height = tall(line);
    const middle = y + row / 2;

    switch (line.kind) {
      case "title":
        write(line.text, WIDTH / 2, y + height / 2, "center", 2);
        break;
      case "center":
        write(line.text, WIDTH / 2, middle, "center");
        break;
      case "rule":
        context.lineWidth = 3;
        context.setLineDash([12, 10]);
        context.beginPath();
        context.moveTo(MARGIN, middle);
        context.lineTo(right, middle);
        context.stroke();
        context.setLineDash([]);
        break;
      case "item": {
        write(line.left, MARGIN, middle);
        if (line.strong) write(line.left, MARGIN + 2, middle);
        if (line.right) write(line.right, right, middle, "right");
        if (line.void) {
          const { width } = context.measureText(line.left);
          context.fillRect(MARGIN - 6, middle - 1, width + 12, 4);
        }
        if (line.note) {
          context.globalAlpha = 0.72;
          write(
            line.note,
            MARGIN + ((right - MARGIN) / COLUMNS) * 2,
            middle + row * 0.95
          );
          context.globalAlpha = 1;
        }
        break;
      }
      case "total":
        write(line.left, MARGIN, y + height / 2, "left", 1.5);
        write(line.right, right, y + height / 2, "right", 1.5);
        break;
      case "bars": {
        const { width, bars } = barcode(line.value);
        const unit = Math.floor((right - MARGIN) / width);
        const start = (WIDTH - width * unit) / 2;
        for (const bar of bars) {
          context.fillRect(
            start + bar.x * unit,
            y + row * 0.2,
            bar.width * unit,
            row * 2.5
          );
        }
        break;
      }
      case "space":
        break;
    }

    const from = y / canvas.height;
    y += height;
    return { from, to: y / canvas.height };
  });

  // Torn off on a serrated edge.
  context.globalCompositeOperation = "destination-out";
  const tooth = WIDTH / TEETH;
  context.beginPath();
  for (let index = 0; index < TEETH; index += 1) {
    context.moveTo(index * tooth, canvas.height + 1);
    context.lineTo((index + 0.5) * tooth, canvas.height - TOOTH);
    context.lineTo((index + 1) * tooth, canvas.height + 1);
  }
  context.fill();
  context.globalCompositeOperation = "source-over";

  return { canvas, printed };
}

/** A rubber stamp, inked unevenly. */
export async function printStamp(text: string, color = "#ffffff") {
  await document.fonts.load('800 80px "Mona Sans Variable"');

  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.strokeStyle = context.fillStyle = color;
  context.lineWidth = 16;
  context.beginPath();
  context.roundRect(16, 16, 736, 224, 26);
  context.stroke();
  context.font = '800 132px "Mona Sans Variable", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 384, 136, 660);

  context.globalCompositeOperation = "destination-out";
  for (let speck = 0; speck < 900; speck += 1) {
    // The same specks every time.
    const spread = (seed: number) => {
      const value = Math.sin(speck * seed) * 43758.5453;
      return value - Math.floor(value);
    };
    context.globalAlpha = 0.25 + spread(3.71) * 0.6;
    context.beginPath();
    context.arc(
      spread(12.9898) * 768,
      spread(78.233) * 256,
      0.6 + spread(5.13) * 3.2,
      0,
      Math.PI * 2
    );
    context.fill();
  }
  return canvas;
}
