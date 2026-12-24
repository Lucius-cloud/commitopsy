import { Combobox as Base } from "@base-ui/react/combobox";
import { Check, ChevronsUpDown } from "lucide-react";

import { inputClass, type ControlProps } from "./field";

export interface Choice {
  value: string;
  label: string;
}

/** A searchable list, for more choices than a select can hold. */
export function Combobox({
  choices,
  value,
  onChange,
  placeholder,
  empty,
  control
}: {
  choices: Choice[];
  value: Choice | null;
  onChange: (choice: Choice | null) => void;
  placeholder: string;
  empty: string;
  control: ControlProps;
}) {
  return (
    <Base.Root
      items={choices}
      value={value}
      onValueChange={onChange}
      isItemEqualToValue={(item, selected) => item.value === selected.value}
      limit={100}
    >
      <div className="relative">
        <Base.Input
          {...control}
          placeholder={placeholder}
          className={`${inputClass} pr-10`}
        />
        <ChevronsUpDown
          aria-hidden
          size={16}
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-soft"
        />
      </div>
      <Base.Portal>
        <Base.Positioner sideOffset={4} className="z-40">
          <Base.Popup className="max-h-[min(18rem,var(--available-height))] w-(--anchor-width) overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-float">
            <Base.Empty className="px-3 py-2 text-ink-soft empty:hidden">
              {empty}
            </Base.Empty>
            <Base.List>
              {(choice: Choice) => (
                <Base.Item
                  key={choice.value}
                  value={choice}
                  className="flex min-h-11 cursor-default items-center gap-3 rounded px-3 outline-none data-highlighted:bg-hover md:min-h-9"
                >
                  <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                    {choice.label}
                  </span>
                  <Base.ItemIndicator>
                    <Check aria-hidden size={18} className="text-trail" />
                  </Base.ItemIndicator>
                </Base.Item>
              )}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
