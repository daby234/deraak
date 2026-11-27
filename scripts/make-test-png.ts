import sharp from "sharp";
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#1a2b33"/><text x="60" y="35" font-size="14" fill="#7ef" text-anchor="middle">Deraak Test</text></svg>`;
const buf = await sharp(Buffer.from(svg)).png().toBuffer();
await Bun.write("scripts/test-image.png", buf);
console.log("PNG bytes:", buf.length);
