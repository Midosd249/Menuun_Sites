// Pure dimension math for upload compression (unit-tested).
// Longest side capped at maxDimension, aspect preserved, never upscale.
export function scaledDimensions(width, height, maxDimension) {
  const w = Math.max(1, Math.round(width) || 1);
  const h = Math.max(1, Math.round(height) || 1);
  const cap = Math.max(1, Math.round(maxDimension) || 1);
  const longest = Math.max(w, h);
  if (longest <= cap) return { width: w, height: h, resized: false };
  const scale = cap / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true,
  };
}

// Upload caps per surface (longest side, px).
export const IMAGE_CAPS = {
  logo: 1600,
  hero: 1600,
  location: 1200,
  gallery: 1200,
  service: 800,
  barber: 800,
};
