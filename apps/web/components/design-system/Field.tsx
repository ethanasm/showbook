"use client";

import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import "./datebook.css";

export interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  /** One control, normally `<FieldInput />`. It gets the id, aria-describedby and aria-invalid. */
  children: ReactNode;
}

export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;
  const control = Children.map(children, (child) =>
    isValidElement(child)
      ? cloneElement(child as ReactElement<Record<string, unknown>>, {
          id,
          "aria-describedby": describedBy,
          "aria-invalid": error ? true : undefined,
        })
      : child,
  );
  return (
    <div className="dbk-fld">
      <label htmlFor={id}>{label}</label>
      {control}
      {hint && (
        <span id={hintId} className="dbk-fld__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="dbk-fld__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function FieldInput({
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={["dbk-in", className].filter(Boolean).join(" ")}
      {...rest}
    />
  );
}
