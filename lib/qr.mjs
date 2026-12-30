import { encode } from "uqr";

// Local QR generation. uqr is MIT-licensed with zero dependencies; the salon
// URL never leaves the device/server (previously it was sent to a third-party
// QR image service). We render the module matrix ourselves as SVG so the
// download is a same-origin blob, not a cross-origin image.
export function qrMatrix(text) {
  const { data } = encode(String(text), { ecc: "M", border: 0 });
  return data;
}

export function qrSvg(text, { size = 320, margin = 2, dark = "#171815", light = "#ffffff" } = {}) {
  const matrix = qrMatrix(text);
  const count = matrix.length;
  const total = count + margin * 2;
  let path = "";
  for (let y = 0; y < count; y += 1) {
    for (let x = 0; x < count; x += 1) {
      if (matrix[y][x]) path += `M${x + margin} ${y + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" role="img"><rect width="${total}" height="${total}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}

export function qrSvgDataUrl(text, options) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qrSvg(text, options));
}
