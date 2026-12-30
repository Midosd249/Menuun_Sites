import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Menuun — إدارة الصالونات",
    short_name: "Menuun",
    description: "إدارة خدمات الصالون وفريق العمل والمواعيد مع تنبيهات فورية.",
    lang: "ar",
    dir: "rtl",
    start_url: "/owner",
    scope: "/",
    display: "standalone",
    background_color: "#102A22",
    theme_color: "#102A22",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
