import type { ReactNode } from "react";

import { Logo } from "./logo";

/** A whole page with one thing to say and, usually, one thing to do. */
export function MessagePage({
  title,
  children,
  action,
  standalone = true
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  /** False inside the workspace shell, which has its own header. */
  standalone?: boolean;
}) {
  const content = (
    <div className="max-w-xl py-16 md:py-24">
      <title>{`${title} – Commitopsy`}</title>
      <h1 className="text-title font-bold tracking-tight">{title}</h1>
      <div className="mt-4 text-lg text-ink-soft">{children}</div>
      {action ? <div className="mt-8 flex flex-wrap gap-3">{action}</div> : null}
    </div>
  );

  if (!standalone) return content;

  return (
    <div className="mx-auto max-w-6xl px-4 md:px-8">
      <header className="flex h-16 items-center">
        <Logo />
      </header>
      <main>{content}</main>
    </div>
  );
}
