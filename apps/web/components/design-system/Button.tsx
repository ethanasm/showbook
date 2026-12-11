"use client";

import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import "./datebook.css";

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "ink" | "accent" | "soft" | "danger";
  size?: "md" | "sm";
  /** Leading icon. Decorative: the label names the control. */
  icon?: ReactNode;
  /** Renders a link instead of a button. */
  href?: string;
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
    return (
      <Link href={href} className={cls}>
        {content}
      </Link>
    );
  }
  return (
    <button type={type} className={cls} {...rest}>
      {content}
    </button>
  );
}
