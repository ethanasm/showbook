/**
 * Mobile design-system primitives — mirror the web `design-system/`
 * components so the two surfaces share visual language. See each file
 * for the matching web counterpart.
 */

export { Button, type ButtonProps, type ButtonVariant, type ButtonSize } from './Button';
export { ContentColumn, type ContentColumnProps } from './ContentColumn';
export { DateTile, type DateTileProps } from './DateTile';
export { Eyebrow } from './Eyebrow';
export { EmptyStateHero, type EmptyHeroKind } from './EmptyStateHero';
export { GlowBackdrop } from './GlowBackdrop';
export { GradientEmphasis } from './GradientEmphasis';
export { KindChip } from './KindChip';
export {
  MoreButton,
  MORE_BUTTON_SIZE,
  MORE_BUTTON_COMPACT_SIZE,
  moreButtonLabel,
  type MoreButtonProps,
} from './MoreButton';
export { PulseDot } from './PulseDot';
export { PulseLabel } from './PulseLabel';
export { RemoteImage, type RemoteImageProps } from './RemoteImage';
export {
  StackedCards,
  type StackedCardItem,
  type StackedCardState,
} from './StackedCards';
export { Ticket, useTicketInk, type TicketProps } from './Ticket';
