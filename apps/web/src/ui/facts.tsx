import clsx from "clsx";
import type { ReactNode } from "react";

export const Facts = ({
  narrow = false,
  children
}: {
  /** For half-width sections. */
  narrow?: boolean;
  children: ReactNode;
}) => (
  <dl
    className={clsx(
      "grid gap-x-8 gap-y-6 sm:grid-cols-2",
      !narrow && "lg:grid-cols-4"
    )}
  >
    {children}
  </dl>
);

export const Fact = ({
  name,
  children
}: {
  name: string;
  children: ReactNode;
}) => (
  <div className="min-w-0">
    <dt className="text-sm text-ink-soft">{name}</dt>
    <dd className="mt-1 text-lg font-medium wrap-anywhere">{children}</dd>
  </div>
);
