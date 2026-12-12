/**
 * ErrorBoundary — class component that catches descendant render errors
 * and renders a themed fallback UI with a retry button.
 *
 * Wrap each route group's _layout in one so a single screen's crash
 * doesn't take down the whole app. For deeper isolation, wrap individual
 * heavy screens too (Map, Lightbox, Setlist composer).
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { SystemState } from './SystemState';
import { Button } from './design-system/Button';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  /**
   * Optional override fallback. Receives the error and a reset callback.
   * If omitted, a sensible default is rendered.
   */
  fallback?: (props: { error: Error; reset: () => void }) => React.ReactElement;
  /** Called once whenever an error is caught (for logging / telemetry). */
  onError?: (error: Error, info: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  override render(): React.ReactNode {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback({ error: this.state.error, reset: this.reset });
      }
      return <DefaultErrorFallback error={this.state.error} reset={this.reset} />;
    }
    return this.props.children;
  }
}

/**
 * Default fallback. Themed via useTheme hook (allowed inside a function
 * component — class component delegates rendering to this).
 *
 * Datebook: the shared `SystemState` in the danger tone with a yellow
 * Try again pill, centred in a 480pt column on medium and tablet.
 */
function DefaultErrorFallback({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <SystemState
      tone="danger"
      icon={<AlertTriangle size={30} color={colors.danger} strokeWidth={1.8} />}
      title="Something went wrong"
      body={error.message || 'The screen hit an unexpected error.'}
    >
      <Button label="Try again" onPress={reset} size="lg" fullWidth />
    </SystemState>
  );
}
