"use client";

import { Button } from "@/components/design-system/Button";
import { EmptyState } from "@/components/design-system/EmptyState";
import "@/components/design-system/states.css";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="dbk-errpage" data-testid="app-error">
      <EmptyState
        kind="error"
        headingLevel={1}
        title="Something went wrong"
        body="The page hit an unexpected error. Try again — if it keeps happening, refresh or head home."
        action={
          <>
            <Button variant="ink" onClick={() => reset()}>
              Try again
            </Button>
            <Button variant="soft" href="/home">
              Back to home
            </Button>
            {error.digest ? (
              <span className="dbk-errpage__ref">ref: {error.digest}</span>
            ) : null}
          </>
        }
      />
    </div>
  );
}
