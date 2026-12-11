import { Eye, Home, Map, MapPin, Music, Plus, Ticket } from "lucide-react";
import type { ComponentType } from "react";

export interface NavItem {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
}

/**
 * Top-bar destinations (900px and up). Order encodes the verb flow:
 * find, keep, then browse. Discover surfaces things to add; Shows holds
 * both plans and history behind an Upcoming | Past switch.
 */
export const NAV_ITEMS: NavItem[] = [
  { id: "home", label: "Home", icon: Home },
  { id: "discover", label: "Discover", icon: Eye },
  { id: "shows", label: "Shows", icon: Ticket },
  { id: "map", label: "Map", icon: Map },
  { id: "venues", label: "Venues", icon: MapPin },
  { id: "artists", label: "Artists", icon: Music },
];

/** Destinations that move into the avatar menu under 900px. */
export const MENU_BROWSE_ITEMS: NavItem[] = NAV_ITEMS.filter(
  (i) => i.id === "venues" || i.id === "artists",
);

export interface BottomNavItem extends NavItem {
  /** The yellow create action in the middle of the bar. */
  isAddButton?: boolean;
}

/**
 * Bottom bar (under 900px). The centre "+" goes straight to /add; it is a
 * create action, not a navigation hub. Venues and Artists live in the
 * avatar menu, and Preferences moved there from the old "Me" tab.
 */
export const BOTTOM_NAV_ITEMS: BottomNavItem[] = [
  { id: "home", label: "Home", icon: Home },
  { id: "shows", label: "Shows", icon: Ticket },
  { id: "add", label: "Add a show", icon: Plus, isAddButton: true },
  { id: "map", label: "Map", icon: Map },
  { id: "discover", label: "Discover", icon: Eye },
];
