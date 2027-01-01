import { Copy } from "lucide-react";
import { toast } from "sonner";

import { toText, type ReceiptLine } from "../../paper/lines";
import { Receipt } from "../../paper/receipt";
import { Button } from "../../ui/button";

/** The incident to take along. It repeats the page, so only the button is read out. */
export function IncidentReceipt({ lines }: { lines: ReceiptLine[] }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toText(lines));
      toast("Receipt copied");
    } catch {
      toast.error("Your browser didn’t allow copying.");
    }
  };

  return (
    <section
      aria-label="Receipt"
      className="mx-auto w-full max-w-88 relative @min-[76rem]:sticky @min-[76rem]:top-24 @min-[76rem]:self-start"
    >
      <div aria-hidden className="feed text-sm">
        <Receipt lines={lines} />
      </div>
      <div className="mt-5 flex justify-center">
        <Button onClick={() => void copy()}>
          <Copy aria-hidden size={16} />
          Copy as text
        </Button>
      </div>
    </section>
  );
}
