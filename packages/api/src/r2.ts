import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// ---------------------------------------------------------------------------
// R2 client (S3-compatible)
// ---------------------------------------------------------------------------

let client: S3Client | null = null;

export function getR2Client(): S3Client {
  if (client) return client;

  const accountId = process.env.R2_ACCOUNT_ID;
  if (!accountId) throw new Error('R2_ACCOUNT_ID is not set');

  client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    },
    // AWS SDK v3 ≥ 3.729 injects `x-amz-checksum-crc32` / `x-amz-sdk-checksum-algorithm`
    // into every PUT — including presigned URLs — as "default integrity protections".
    // The checksum is computed against an empty body when the URL is signed, so a
    // browser/RN client PUT-ing real bytes against the URL trips R2's checksum
    // validator and gets a 403. WHEN_REQUIRED + forcePathStyle is the supported
    // R2 configuration; see https://developers.cloudflare.com/r2/api/s3/api/.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    forcePathStyle: true,
  });

  return client;
}

// ---------------------------------------------------------------------------
// Upload a buffer directly to R2
// ---------------------------------------------------------------------------

export async function uploadToR2(
  key: string,
  body: Buffer,
  contentType: string
): Promise<void> {
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
}

// ---------------------------------------------------------------------------
// Delete object from R2
// ---------------------------------------------------------------------------

export async function deleteFromR2(key: string): Promise<void> {
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';

  await s3.send(
    new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    })
  );
}

// ---------------------------------------------------------------------------
// List objects under a prefix (follows continuation tokens)
// ---------------------------------------------------------------------------

export async function* listR2Objects(
  prefix: string,
): AsyncGenerator<{ key: string; lastModified: Date | null }> {
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';
  let token: string | undefined;

  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: token,
      }),
    );
    for (const obj of page.Contents ?? []) {
      if (obj.Key) yield { key: obj.Key, lastModified: obj.LastModified ?? null };
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

// ---------------------------------------------------------------------------
// Read object metadata from R2
// ---------------------------------------------------------------------------

export async function headFromR2(
  key: string
): Promise<{ bytes: number; contentType: string | null }> {
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';

  const response = await s3.send(
    new HeadObjectCommand({
      Bucket: bucket,
      Key: key,
    })
  );

  return {
    bytes: response.ContentLength ?? 0,
    contentType: response.ContentType ?? null,
  };
}

// ---------------------------------------------------------------------------
// Generate presigned upload URL (direct client uploads)
// ---------------------------------------------------------------------------

/**
 * A presigned PUT for one object of exactly `contentLength` bytes.
 *
 * The size is bound into the signature: the URL carries `content-length` in
 * `X-Amz-SignedHeaders`, the client must send exactly that many bytes, and
 * R2 rejects anything else with a 403 (SignatureDoesNotMatch). A presigned
 * PUT without it accepts a body of any size, so a URL handed out against a
 * reserved quota of N bytes would take a multi-gigabyte upload. That is why
 * the size is required here.
 *
 * It is the exact size, not a ceiling: SigV4 signs a header value, and there
 * is no "at most" form of a presigned PUT. A caller that only knows an upper
 * bound has to have the client declare the exact size first.
 *
 * Media uploads do not use this today: `getMediaUploadUrl` routes every
 * client through `PUT /api/media/upload`, which enforces the reserved size
 * itself. The only caller is the admin R2 self-test.
 */
export async function getPresignedUploadUrl(
  key: string,
  contentType: string,
  contentLength: number,
  expiresIn = 3600,
): Promise<string> {
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0) {
    throw new Error('getPresignedUploadUrl: contentLength must be a positive integer');
  }
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: contentLength,
  });
  // The presigner (3.1181) already signs content-length once the command
  // carries it. Naming it in `signableHeaders` keeps that true if a later SDK
  // moves the header onto its unsigned list; r2.test.ts asserts the result.
  return getSignedUrl(s3, command, {
    expiresIn,
    signableHeaders: new Set(['content-length']),
  });
}

// ---------------------------------------------------------------------------
// Generate presigned read URL
// ---------------------------------------------------------------------------

export async function getPresignedReadUrl(
  key: string,
  expiresIn = 3600
): Promise<string> {
  const s3 = getR2Client();
  const bucket = process.env.R2_BUCKET_NAME ?? 'showbook';

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  return getSignedUrl(s3, command, { expiresIn });
}

// ---------------------------------------------------------------------------
// Construct public URL from key
// ---------------------------------------------------------------------------

export function getPublicUrl(key: string): string {
  return `${process.env.R2_PUBLIC_URL}/${key}`;
}
