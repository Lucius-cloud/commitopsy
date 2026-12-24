import { Menu as Base } from "@base-ui/react/menu";
import clsx from "clsx";
import { Check } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

const itemClass =
  "flex min-h-11 cursor-default items-center gap-3 rounded px-3 outline-none " +
  "data-highlighted:bg-hover md:min-h-9";

export const MenuRoot = Base.Root;
export const MenuGroup = Base.Group;
export const MenuRadioGroup = Base.RadioGroup;

export function MenuTrigger({
  className,
  ...props
}: Omit<ComponentProps<typeof Base.Trigger>, "className"> & {
  className?: string;
}) {
  return (
    <Base.Trigger
      className={clsx(
        "inline-flex min-h-11 min-w-0 items-center gap-2 rounded-md px-3 hover:bg-hover data-popup-open:bg-hover md:min-h-10",
        className
      )}
      {...props}
    />
  );
}

export function MenuPopup({
  align = "start",
  children
}: {
  align?: "start" | "end";
  children: ReactNode;
}) {
  return (
    <Base.Portal>
      <Base.Positioner align={align} sideOffset={6} className="z-20">
        <Base.Popup
          className={clsx(
            "max-h-(--available-height) w-72 max-w-(--available-width) origin-(--transform-origin) overflow-y-auto",
            "rounded-lg border border-line bg-raised p-1 shadow-float outline-none",
            "transition-[opacity,scale] duration-150 ease-out",
            "data-starting-style:opacity-0 data-ending-style:opacity-0",
            "motion-safe:data-starting-style:scale-[0.97] motion-safe:data-ending-style:scale-[0.97]",
            // Keyboard use should feel immediate.
            "data-instant:duration-0"
          )}
        >
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <Base.GroupLabel className="px-3 pt-2 pb-1 text-sm text-ink-soft">
      {children}
    </Base.GroupLabel>
  );
}

export function MenuItem(
  props: Omit<ComponentProps<typeof Base.Item>, "className">
) {
  return <Base.Item className={itemClass} {...props} />;
}

export function MenuRadioItem({
  value,
  children
}: {
  value: string;
  children: ReactNode;
}) {
  return (
    <Base.RadioItem value={value} closeOnClick className={itemClass}>
      <span className="min-w-0 flex-1">{children}</span>
      <Base.RadioItemIndicator>
        <Check aria-hidden size={18} className="text-trail" />
      </Base.RadioItemIndicator>
    </Base.RadioItem>
  );
}

export function MenuSeparator() {
  return <Base.Separator className="my-1 h-px bg-line" />;
}
