import { scaledDimensions } from "./image-size.mjs";

/**
 * Compress/resize an image in the browser before upload: canvas ->
 * WebP (alpha preserved, so transparent logos stay transparent),
 * longest side capped per surface, quality ~0.82. A 10MB phone
 * photo becomes a few hundred KB, which is what visitors download.
 *
 * Failure of any step (decode, canvas, encode) returns the original
 * file untouched — compression must never block an upload. If no
 * resize was needed and WebP came out larger, the original wins.
 */
export async function compressImageFile(
  file: File,
  maxDimension: number,
  quality = 0.82,
): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
    return file;
  }
  try {
    const bitmap = await decode(file);
    try {
      const { width, height, resized } = scaledDimensions(
        bitmap.width, bitmap.height, maxDimension,
      );
      if (!resized && file.size <= 350 * 1024) return file;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(bitmap as CanvasImageSource, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality),
      );
      if (!blob || blob.type !== "image/webp") return file;
      if (!resized && blob.size >= file.size) return file;
      const name = file.name.replace(/\.[^.]+$/, "") + ".webp";
      return new File([blob], name, { type: "image/webp", lastModified: Date.now() });
    } finally {
      if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();
    }
  } catch {
    return file;
  }
}

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Fall through to the <img> decoder (older Safari etc.).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // Revoke after decode; the bitmap pixels are already rasterized
    // for drawImage in every engine that supports img.decode().
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
