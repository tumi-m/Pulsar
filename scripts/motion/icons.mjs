/**
 * The app's icon at the sizes phones ask for, from public/icon.svg.
 * iPhones take no SVG, and Android masks what it is given to its own shape,
 * so the picture runs to every edge and its record sits inside the safe middle.
 *
 *   npm run motion:icons
 */
import sharp from "sharp";

for (const [size, name] of [
  [180, "apple-touch-icon"],
  [192, "icon-192"],
  [512, "icon-512"],
]) {
  await sharp("public/icon.svg", { density: 300 }).resize(size, size).png({ palette: true, quality: 95, dither: 0.6 }).toFile(`public/${name}.png`);
}
