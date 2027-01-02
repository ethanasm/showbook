import type { trpc } from '@/lib/trpc';
import type { UploadServer } from './upload';

export function makeUploadServer(
  client: ReturnType<typeof trpc.useUtils>['client'],
): UploadServer {
  // The mobile tRPC client returns the server's DTOs directly, so we wrap
  // the procedures into the small `UploadServer` interface our pipeline
  // talks to. Errors propagate as-is — `mapServerError` in `upload.ts`
  // handles BAD_REQUEST quota messages and HTTP-status edge cases.
  return {
    createUploadIntent: (input) => client.media.createUploadIntent.mutate(input),
    completeUpload: (input) =>
      client.media.completeUpload.mutate(input).then((dto) => ({
        id: dto.id,
        showId: dto.showId,
        mediaType: dto.mediaType,
        status: dto.status,
        caption: dto.caption,
        bytes: dto.bytes,
        performerIds: dto.performerIds,
        urls: dto.urls,
      })),
  };
}
