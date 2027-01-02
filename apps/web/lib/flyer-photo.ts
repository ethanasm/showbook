/** The long side sent to be read. Small print on a poster is still clear at this size. */
const MAX_SIDE = 2200;

/** An iPhone's HEIC, which most browsers can't draw, as a JPEG. */
async function converted(file: File): Promise<ImageBitmap> {
  const { heicTo } = await import("heic-to");
  return createImageBitmap(await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 }));
}

/**
 * A photo as a smaller JPEG data URL, which also leaves its location behind.
 * Null for a file that is no picture this browser can use.
 */
export async function flyerPhoto(file: File): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(file).catch(() => converted(file));
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}
