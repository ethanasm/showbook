import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loginAndSeedAsWorker, workerShowId } from './helpers/auth';

/** The browser decoded the picture, rather than showing a broken-image box. */
async function expectDrawn(photo: Locator) {
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 60000 })
    .toBeGreaterThan(0);
}

async function loginAndSeed(page: Page) {
  await loginAndSeedAsWorker(page);
}

async function gotoRadioheadMSG(page: Page): Promise<string> {
  const id = await workerShowId(page, {
    headliner: 'Radiohead',
    venueName: 'Madison Square Garden',
    state: 'past',
  });
  if (!id) throw new Error('Radiohead @ MSG show not seeded');
  // Land on the Media tab directly so the existing <MediaSection>
  // (`data-testid="media-section"`) is mounted. The 4-tab show page
  // defaults to Overview otherwise.
  await page.goto(`/shows/${id}?tab=media`);
  // Scope to <main>: Next 16 streaming SSR leaves the Suspense fallback
  // (the same `Loading show…` markup) behind in a hidden `<div id="S:N">`
  // outside <main>, which would trip strict-mode if we matched globally.
  await page.locator('main').getByText('Loading show…').waitFor({ state: 'detached', timeout: 120000 });
  await expect(page.getByTestId('media-section')).toBeVisible({ timeout: 120000 });
  return id;
}

test.describe('media upload UX', () => {
  test.setTimeout(180000);

  test.beforeEach(async ({ page }) => {
    await loginAndSeed(page);
  });

  test('uploads a screenshot photo, renders a video tile, and handles unsupported files', async ({
    page,
  }, testInfo) => {
    await gotoRadioheadMSG(page);

    const screenshotPath = testInfo.outputPath('media-upload-source.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    await testInfo.attach('media-desktop-empty', {
      path: screenshotPath,
      contentType: 'image/png',
    });

    await page.getByTestId('media-photo-input').setInputFiles(screenshotPath);
    await expect(page.getByTestId('media-gallery').locator('img')).toHaveCount(1, {
      timeout: 20000,
    });
    await expectDrawn(page.getByTestId('media-gallery').locator('img'));
    await expect(page.getByTestId('media-quota')).toContainText('/ 300 MB show');

    await page.setViewportSize({ width: 760, height: 860 });
    const halfWidthPath = testInfo.outputPath('media-half-width.png');
    await page.screenshot({ path: halfWidthPath, fullPage: true });
    await testInfo.attach('media-half-width', {
      path: halfWidthPath,
      contentType: 'image/png',
    });

    const fixtureDir = testInfo.outputPath('fixtures');
    await mkdir(fixtureDir, { recursive: true });
    const videoPath = path.join(fixtureDir, 'tiny.mp4');
    await writeFile(
      videoPath,
      Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
        0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00,
        0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d,
        0x00, 0x00, 0x00, 0x08, 0x6d, 0x64, 0x61, 0x74,
      ]),
    );
    await page.getByTestId('media-video-input').setInputFiles(videoPath);
    await expect(page.getByTestId('media-gallery').locator('video')).toHaveCount(1, {
      timeout: 20000,
    });

    const badFilePath = path.join(fixtureDir, 'not-an-image.txt');
    await writeFile(badFilePath, 'not an image');
    await page.getByTestId('media-photo-input').setInputFiles(badFilePath);
    await expect(page.getByTestId('media-upload-error')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobilePath = testInfo.outputPath('media-mobile.png');
    await page.screenshot({ path: mobilePath, fullPage: true });
    await testInfo.attach('media-mobile', {
      path: mobilePath,
      contentType: 'image/png',
    });
  });
});

/**
 * Upload the way the phone app does (`buildIntentInput` in
 * apps/mobile/lib/media/upload.ts): the original file as the only variant.
 */
async function uploadFromPhone(page: Page, showId: string, file: string, mimeType: string) {
  const body = await readFile(file);
  const call = async <T>(procedure: string, input: unknown): Promise<T> => {
    const res = await page.request.post(`/api/trpc/${procedure}`, { data: { json: input } });
    expect(res.ok(), await res.text()).toBe(true);
    return ((await res.json()) as { result: { data: { json: T } } }).result.data.json;
  };
  const intent = await call<{ assetId: string; targets: { uploadUrl: string }[] }>(
    'media.createUploadIntent',
    {
      showId,
      mediaType: 'photo',
      mimeType,
      sourceBytes: body.length,
      storedBytes: body.length,
      variants: [{ name: 'source', mimeType, bytes: body.length }],
    },
  );
  const put = await page.request.put(intent.targets[0]!.uploadUrl, {
    data: body,
    headers: { 'Content-Type': mimeType },
  });
  expect(put.ok()).toBe(true);
  await call('media.completeUpload', { assetId: intent.assetId });
}

test.describe('photos added from the phone app', () => {
  test.setTimeout(180000);

  test('show in the gallery, HEIC included', async ({ page }, testInfo) => {
    await loginAndSeed(page);
    const showId = await gotoRadioheadMSG(page);

    const png = testInfo.outputPath('phone.png');
    await page.screenshot({ path: png });
    await uploadFromPhone(page, showId, png, 'image/png');
    // Chromium can't decode HEIC, so this one only shows once it is converted.
    const heic = path.join(__dirname, 'fixtures', 'photos', 'phone-photo.heic');
    await uploadFromPhone(page, showId, heic, 'image/heic');

    await page.reload();
    // By card: the HEIC's <img> goes away while it is converted, and loads late.
    const frames = page.getByTestId('media-gallery').locator('.media-card__frame');
    await expect(frames).toHaveCount(2, { timeout: 60000 });
    for (const frame of await frames.all()) await frame.scrollIntoViewIfNeeded();
    // The PNG came straight from storage; only the HEIC was converted.
    const converted = frames.locator('img[src^="blob:"]');
    await expect(converted).toHaveCount(1, { timeout: 60000 });
    await expect(frames.locator('img')).toHaveCount(2);
    for (const photo of await frames.locator('img').all()) await expectDrawn(photo);
    await expect(converted).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('phone-photos.png'), fullPage: true });
  });
});
