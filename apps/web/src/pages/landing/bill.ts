import type { ReceiptLine } from "../../paper/lines";

/*
 * The made-up outage of the public page, as the receipt it leaves behind.
 * It is the same one as in the line-up and the case file, and it happened on
 * a Friday the 13th, just before five. Nobody is surprised.
 */

export const BILL: ReceiptLine[] = [
  { kind: "title", text: "COMMITOPSY" },
  { kind: "center", text: "We keep the receipts" },
  { kind: "space" },
  { kind: "item", left: "acme/checkout", right: "Fri 13 Nov" },
  { kind: "item", left: "production", right: "16:52" },
  { kind: "rule" },
  {
    kind: "item",
    left: "Commit 4f2c9d1",
    right: "-13:00",
    note: "“tiny change”"
  },
  { kind: "item", left: "Tests passed", right: "-09:00", note: "allegedly" },
  { kind: "item", left: "Deploy run started", right: "-08:30" },
  {
    kind: "item",
    left: "Deployment finished",
    right: "-03:00",
    note: "yes, on a Friday"
  },
  { kind: "item", left: "First failed check", right: "00:00", strong: true },
  {
    kind: "item",
    left: "Second failed check",
    right: "+01:00",
    strong: true
  },
  { kind: "rule" },
  { kind: "item", left: "DNS", right: "no record", void: true },
  { kind: "item", left: "Cosmic rays", right: "no record", void: true },
  { kind: "rule" },
  { kind: "total", left: "OUTAGE", right: "9 MIN" },
  { kind: "item", left: "Cause", right: "not included" },
  { kind: "item", left: "Blame", right: "not included" },
  { kind: "rule" },
  { kind: "center", text: "No refunds on Friday deploys" },
  { kind: "bars", value: "4F2C9D1" },
  { kind: "center", text: "A made-up outage" }
];
