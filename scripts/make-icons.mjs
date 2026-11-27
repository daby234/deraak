/**
 * توليد أيقونات تطبيق «درعك» PWA من رسم SVG واحد
 * التشغيل: bun scripts/make-icons.mjs
 */
import sharp from "sharp";
import { mkdirSync } from "fs";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#121722"/>
      <stop offset="100%" stop-color="#090b10"/>
    </linearGradient>
    <linearGradient id="gold" x1="26" y1="12" x2="102" y2="116" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E5C779"/>
      <stop offset="55%" stop-color="#C9A34A"/>
      <stop offset="100%" stop-color="#9C7D33"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.3" r="0.75">
      <stop offset="0%" stop-color="#C9A34A" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#C9A34A" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="url(#bg)"/>
  <rect width="128" height="128" rx="28" fill="url(#glow)"/>
  <path d="M64 16 L104 30 V62 C104 84 87.5 100.5 64 110 C40.5 100.5 24 84 24 62 V30 Z"
        fill="#C9A34A" opacity="0.10"/>
  <path d="M64 16 L104 30 V62 C104 84 87.5 100.5 64 110 C40.5 100.5 24 84 24 62 V30 Z"
        fill="none" stroke="url(#gold)" stroke-width="6" stroke-linejoin="round"/>
  <path d="M64 25 L95 36 V61.5 C95 78.5 82.5 91 64 99 C45.5 91 33 78.5 33 61.5 V36 Z"
        fill="none" stroke="#C9A34A" stroke-opacity="0.45" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M46 62 L58 74 L84 46" fill="none" stroke="#E5C779"
        stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="24" cy="62" r="4" fill="#E5C779"/>
  <circle cx="104" cy="62" r="4" fill="#E5C779"/>
</svg>`;

async function main() {
  mkdirSync("/home/z/my-project/public/icons", { recursive: true });
  const targets = [
    { size: 512, name: "icon-512.png" },
    { size: 192, name: "icon-192.png" },
    { size: 180, name: "apple-touch-icon.png" },
  ];
  for (const t of targets) {
    await sharp(Buffer.from(SVG))
      .resize(t.size, t.size)
      .png()
      .toFile(`/home/z/my-project/public/icons/${t.name}`);
    console.log(`✅ ${t.name} (${t.size}×${t.size})`);
  }
}

main().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
