import clsx from "clsx";
import type { ComponentProps } from "react";

export const controlClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 " +
  "font-medium transition-[background-color,scale] duration-150 ease-out " +
  "motion-safe:active:scale-[0.97] md:min-h-10";

export const secondaryClass =
  "border border-line bg-raised text-ink hover:bg-hover";

export const primaryClass = "bg-action text-on-action hover:bg-action-hover";

interface ButtonProps extends ComponentProps<"button"> {
  variant?: "primary" | "secondary";
  /** Keeps focus and announces the wait, unlike `disabled`. */
  pending?: boolean;
}

export function Button({
  variant = "secondary",
  pending = false,
  className,
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      aria-disabled={pending || undefined}
      className={clsx(
        controlClass,
        variant === "primary" ? primaryClass : secondaryClass,
        pending && "cursor-progress opacity-70",
        className
      )}
      onClick={(event) => {
        if (!pending) onClick?.(event);
      }}
      {...props}
    />
  );
}
