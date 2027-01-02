"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import "./datebook.css";

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "ink" | "accent" | "soft" | "danger";
  size?: "md" | "sm";
  /** Saving: takes no press, but keeps the focus, which `disabled` would drop. */
  busy?: boolean;
  /** Leading icon. Decorative: the label names the control. */
  icon?: ReactNode;
  /** Renders a link instead of a button. */
  href?: string;
  /** Link only. */
  target?: string;
  /** Link only. */
  rel?: string;
  className?: string;
}

export function Button({
  variant = "ink",
  size = "md",
  icon,
  href,
  className,
  children,
  type = "button",
  target,
  rel,
  busy,
  ...rest
}: ButtonProps) {
  const cls = [`dbk-btn dbk-btn--${variant} dbk-btn--${size}`, className]
    .filter(Boolean)
    .join(" ");
  const content = (
    <>
      {icon}
      {children}
    </>
  );
  if (href !== undefined) {
    const { disabled, onClick, ...anchorRest } = rest;
    return (
      <Link
        {...(anchorRest as Record<string, unknown>)}
        href={href}
        target={target}
        rel={rel}
        className={cls}
        aria-disabled={disabled ? true : undefined}
        tabIndex={disabled ? -1 : undefined}
        onClick={(e) => {
          if (disabled) {
            e.preventDefault();
            return;
          }
          (onClick as ((ev: unknown) => void) | undefined)?.(e);
        }}
      >
        {content}
      </Link>
    );
  }
  return (
    <button
      type={type}
      className={cls}
      {...rest}
      {...(busy && { "aria-disabled": true, onClick: (e) => e.preventDefault() })}
    >
      {content}
    </button>
  );
}
