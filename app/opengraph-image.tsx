// Platform Open Graph image: the full Menuun wordmark, never a lone
// "m". Also used by the private manage-link page, whose OG must carry
// no token and no appointment data (see docs/pwa-og.md).
import { renderOgImage, OG_SIZE } from "./og-shared";

export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Menuun — إدارة الصالونات والحجوزات";
export const revalidate = 86400;

export default async function Image() {
  return renderOgImage({
    title: "إدارة الصالونات والحجوزات",
    subtitle: "صفحة صالونك الرقمية وحجوزات عملائك في مكان واحد",
  });
}
