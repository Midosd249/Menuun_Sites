"use client";

import { useMemo, useState } from "react";
import { Copy, Download, Share2 } from "lucide-react";
import { usePublicOrigin } from "./public-origin-provider";
import { qrSvg, qrSvgDataUrl } from "@/lib/qr.mjs";

export default function SalonQrCard({
  slug,
  salonName,
  published,
}: {
  slug: string;
  salonName: string;
  published: boolean;
}) {
  const publicOrigin = usePublicOrigin();
  const [copied, setCopied] = useState(false);
  const origin = publicOrigin.replace(/\/+$/, "");
  const url = origin && slug ? `${origin}/s/${encodeURIComponent(slug)}` : "";
  // Generated locally in the browser; the salon URL is never sent to a
  // third-party QR service.
  const qrImage = useMemo(() => (url ? qrSvgDataUrl(url, { size: 320 }) : ""), [url]);

  async function copyLink() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  async function shareLink() {
    if (!url) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: salonName, url });
        return;
      } catch {
        return;
      }
    }
    await copyLink();
  }

  function downloadQr() {
    if (!url) return;
    const blob = new Blob([qrSvg(url, { size: 640 })], { type: "image/svg+xml" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = `${slug}-qr.svg`;
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  }

  return (
    <section className="owner-panel owner-qr-card" aria-label={salonName}>
      <h2>{salonName}</h2>
      {published && url ? (
        <div className="owner-qr-card-content">
          <p className="owner-qr-card-link" dir="ltr">{url}</p>
          <img
            className="owner-qr-card-image"
            src={qrImage}
            width="150"
            height="150"
            alt={`رمز QR لصفحة ${salonName}`}
          />
          <div className="owner-qr-card-actions">
            <button className="owner-small-primary" type="button" onClick={copyLink}>
              <Copy size={14} aria-hidden="true" />
              {copied ? "تم النسخ ✓" : "نسخ الرابط"}
            </button>
            <button className="owner-small-primary" type="button" onClick={downloadQr}>
              <Download size={14} aria-hidden="true" />
              تنزيل QR
            </button>
            <button className="owner-small-primary" type="button" onClick={shareLink}>
              <Share2 size={14} aria-hidden="true" />
              مشاركة الرابط
            </button>
          </div>
        </div>
      ) : (
        <p className="owner-qr-card-link">
          الصفحة غير منشورة بعد. أكمل قائمة الجاهزية واضغط «نشر الصفحة» ليظهر رابط الصالون ورمز QR هنا.
        </p>
      )}
    </section>
  );
}
