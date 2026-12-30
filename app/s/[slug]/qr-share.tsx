"use client";
import { useMemo, useState } from "react";
import styles from "./public-salon.module.css";
import { qrSvg, qrSvgDataUrl } from "@/lib/qr.mjs";

export default function SalonQrShare({slug,salonName,templateName,publicOrigin,english=false}:{slug:string;salonName:string;templateName:string;publicOrigin:string;english?:boolean}) {
  const [open,setOpen] = useState(false);
  const publicUrl = publicOrigin.replace(/\/+$/, "") + "/s/" + encodeURIComponent(slug);
  const [copied,setCopied] = useState(false);
  // Generated locally; the salon URL never leaves the visitor's device.
  const qrImage = useMemo(() => qrSvgDataUrl(publicUrl, { size: 320 }), [publicUrl]);
  async function copyLink() {
    try { await navigator.clipboard.writeText(publicUrl); setCopied(true); window.setTimeout(()=>setCopied(false),1800); }
    catch { setCopied(false); }
  }
  function downloadQr() {
    const blob = new Blob([qrSvg(publicUrl, { size: 640 })], { type: "image/svg+xml" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = slug + "-qr.svg";
    anchor.click();
    URL.revokeObjectURL(objectUrl);
  }
  return <div className={styles.shareWrap}>
    <button type="button" className={styles.shareButton} onClick={()=>setOpen(value=>!value)} aria-expanded={open} aria-controls="salon-qr-panel">{english ? "Share this page ↗" : "مشاركة الصفحة ↗"}</button>
    {open && <div className={styles.qrPanel} id="salon-qr-panel">
      <strong>{english ? salonName + " link" : "رابط " + salonName}</strong>
      <p>{english ? "Template: " : "القالب: "}{templateName}</p>
      <p>{english ? "Scan the code to open the salon page directly." : "امسح الرمز لفتح صفحة الصالون مباشرة."}</p>
      <img src={qrImage} alt={(english ? "QR code for " : "رمز QR لصفحة ") + salonName} width="180" height="180"/>
      <button type="button" className={styles.qrDownload} onClick={downloadQr}>{english ? "Download QR code" : "تنزيل رمز QR"}</button>
      <button type="button" className={styles.copyButton} onClick={copyLink}>{copied ? (english ? "Link copied ✓" : "تم نسخ الرابط ✓") : (english ? "Copy page link" : "نسخ رابط الصفحة")}</button>
      <small>{publicUrl}</small>
    </div>}
  </div>;
}
