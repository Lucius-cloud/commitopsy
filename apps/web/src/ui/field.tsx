import clsx from "clsx";
import { useId, type ReactNode } from "react";

export const inputClass =
  "block min-h-11 w-full min-w-0 rounded-md border border-line-strong bg-surface " +
  "px-3 text-ink placeholder:text-ink-soft aria-invalid:border-fail md:min-h-10";

export interface ControlProps {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
}

/** A label, one control, and the hint and error that describe it. */
export function Field({
  label,
  hint,
  error,
  children
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (control: ControlProps) => ReactNode;
}) {
  const id = useId();
  const described = clsx(hint && `${id}-hint`, error && `${id}-error`);

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": described || undefined
      })}
      {hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-ink-soft">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-fail">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Moves to the first field with an error once it has been rendered. */
export function focusFirstError(form: HTMLFormElement) {
  requestAnimationFrame(() =>
    form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus()
  );
}
