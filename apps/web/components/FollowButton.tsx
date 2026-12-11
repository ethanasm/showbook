"use client";

import { Check, Plus } from "lucide-react";
import { Button } from "@/components/design-system/Button";

interface FollowButtonProps {
  isFollowed: boolean;
  isLoading: boolean;
  onToggle: () => void;
  /**
   * Kept so existing call sites compile. Both variants render the same
   * Datebook button; the detail pages size it through the hero.
   */
  variant?: "default" | "compact";
}

/**
 * Follow toggle for the venue and artist detail pages: "Following" is the
 * filled ink button with a check, "Follow" the soft one with a plus.
 */
export function FollowButton({ isFollowed, isLoading, onToggle }: FollowButtonProps) {
  return (
    <Button
      variant={isFollowed ? "ink" : "soft"}
      aria-pressed={isFollowed}
      disabled={isLoading}
      onClick={onToggle}
      icon={isFollowed ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
    >
      {isFollowed ? "Following" : "Follow"}
    </Button>
  );
}
