/** What drifts round the record: sleeves, singles and cassettes. */
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { plate, ring, rounded, screw, turned } from "./parts";
import { canvas, colourTexture, drawLabel, glareTexture, LABEL, loadArt, plain, readable, SLOT, woundTexture } from "./textures";
import { sleeveFor } from "@/lib/sleeve";
import { printSleeve } from "@/lib/sleeve/print";

export interface Drifter {
  id?: string;
  title: string;
  artist: string;
  genre?: string | null;
  /** Where its cover may be, best first. Each must be readable by a canvas. */
  art?: readonly string[];
}

const covers = new Map<string, HTMLImageElement | null>();
const fetchCover = (src: string) =>
  new Promise<HTMLImageElement | null>((done) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    const finish = (ok: HTMLImageElement | null) => {
      clearTimeout(late);
      covers.set(src, ok);
      done(ok);
    };
    const late = setTimeout(() => finish(null), 7000);
    img.onload = () => finish(img.naturalWidth ? img : null);
    img.onerror = () => finish(null);
    img.src = src;
  });

async function coverOf(d: Drifter): Promise<HTMLImageElement | null> {
  for (const src of d.art ?? []) {
    const img = covers.has(src) ? covers.get(src)! : await fetchCover(src);
    if (img) return img;
  }
  return null;
}

function lay(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number) {
  const s = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  ctx.imageSmoothingQuality = "high";
  // One with holes in it is on white card, not on whatever was here before.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
}

/**
 * A record's cover on a square canvas, and again if a better one turns up: the
 * real cover if it comes quickly, a printed sleeve if not, swapped when it does.
 * `words` is off for a label, which is mostly under the light.
 */
export async function dressed(d: Drifter, size: number, words: boolean, show: (c: HTMLCanvasElement) => void): Promise<void> {
  const cover = coverOf(d);
  const quick = d.art?.length ? await Promise.race([cover, new Promise<undefined>((r) => setTimeout(() => r(undefined), 1100))]) : null;
  const [c, ctx] = readable(size, size);
  if (quick) {
    lay(ctx, quick, size);
    return show(c);
  }
  if (words) await printSleeve(ctx, size, d.artist, d.title, d.genre);
  else {
    ctx.fillStyle = sleeveFor(d.artist, d.title, d.genre).ink.stock;
    ctx.fillRect(0, 0, size, size);
    const art = await loadArt(d);
    if (art) ctx.drawImage(art, 0, 0, size, size);
  }
  show(c);
  const late = quick === undefined ? await cover : null;
  if (!late) return;
  lay(ctx, late, size);
  show(c);
}

/** UVs from 0 to 1 over a flat shape centred on the origin. */
function flatUv(g: THREE.BufferGeometry, w: number, h: number) {
  const uv = g.getAttribute("uv");
  const pos = g.getAttribute("position");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  return g;
}

let card: THREE.BufferGeometry | null = null;
let face: THREE.BufferGeometry | null = null;

/** How many pixels across a cover's colours are read at. */
export const SMALL = 32;

/** A twelve-inch sleeve, one unit square, its opening to the right. `px` is its cover, SMALL across, or null where it can't be read. */
export function buildSleeve(d: Drifter, size: number, ready: (cover: HTMLCanvasElement, px: Uint8ClampedArray | null) => void): { group: THREE.Group; front: THREE.Mesh } {
  card ??= plate(1, 1, 0.012, 0.022, { bevel: 0.006, bevels: 2, round: 4 });
  face ??= flatUv(new THREE.ShapeGeometry(rounded(0.99, 0.99, 0.009) as THREE.Shape, 4), 0.99, 0.99);
  const { ink } = sleeveFor(d.artist, d.title, d.genre);
  const group = new THREE.Group();
  const stock = new THREE.MeshStandardMaterial({ color: ink.stock, roughness: 0.82 });
  const body = new THREE.Mesh(card, stock);
  body.position.z = -0.011;
  const print = new THREE.MeshPhysicalMaterial({ map: plain(), color: "#ffffff", roughness: 0.62, clearcoat: 0.18, clearcoatRoughness: 0.3 });
  print.color.set(ink.stock);
  const front = new THREE.Mesh(face, print);
  front.position.z = 0.0125;
  const back = new THREE.Mesh(face, print);
  back.rotation.y = Math.PI;
  back.position.z = -0.0125;
  group.add(body, front, back);
  void dressed(d, size, true, (c) => {
    if (print.map && print.map !== plain()) print.map.needsUpdate = true;
    else print.map = colourTexture(c, 8);
    print.color.set("#ffffff");
    let px: Uint8ClampedArray | null = null;
    const [, dot] = readable(SMALL, SMALL);
    dot.imageSmoothingQuality = "high";
    try {
      dot.drawImage(c, 0, 0, SMALL, SMALL);
      px = dot.getImageData(0, 0, SMALL, SMALL).data;
      // The board's cut edge shows what was printed round it, a little darker.
      const sum = [0, 0, 0];
      for (let i = 0; i < px.length; i++) if (i % 4 < 3) sum[i % 4] += px[i];
      const [r, g, b] = sum.map((v) => v / (SMALL * SMALL * 255));
      stock.color.setRGB(r, g, b, THREE.SRGBColorSpace).multiplyScalar(0.7);
    } catch {
      stock.color.set("#4a4358");
    }
    ready(c, px);
  });
  return { group, front };
}

interface TapeParts {
  screws: THREE.BufferGeometry;
  crosses: THREE.BufferGeometry;
  shell: THREE.BufferGeometry;
  seam: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  liner: THREE.BufferGeometry;
  pane: THREE.BufferGeometry;
  hub: THREE.BufferGeometry;
  packs: [THREE.BufferGeometry, THREE.BufferGeometry];
  label: THREE.BufferGeometry;
  wound: THREE.Texture;
  glare: THREE.Texture;
}
let parts: TapeParts | null = null;
const HUB = 2.125;
/** The hubs' height on the shell. */
const AXLE = LABEL.y + SLOT.y;
const slot = (y: number, less = 0) => rounded(SLOT.w - less, SLOT.h - less, (SLOT.h - less) / 2 - 0.001, 0, y, new THREE.Path());
const round = (x: number, y: number, r: number) => {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, true);
  return p;
};
/** How far the foot stands out from the shell, each side. */
const PROUD = 0.15;

function tapeParts(): TapeParts {
  if (parts) return parts;
  // The foot, where the machine reaches in: thicker than the rest, and drilled
  // right through for the two pins that place the tape and the two that pull it.
  const pins = (more = 0) => [
    ...[-2.72, 2.72].map((x) => round(x, -2.6, 0.25 + more)),
    ...[-1.62, 1.62].map((x) => rounded(0.42 + more, 0.42 + more, 0.07, x, -2.66, new THREE.Path())),
  ];
  const foot = new THREE.Shape();
  foot.moveTo(-3.86, -3.18);
  foot.lineTo(3.86, -3.18);
  foot.lineTo(3.46, -1.86);
  foot.quadraticCurveTo(3.42, -1.76, 3.3, -1.76);
  foot.lineTo(-3.3, -1.76);
  foot.quadraticCurveTo(-3.42, -1.76, -3.46, -1.86);
  foot.closePath();
  foot.holes = pins();
  const shape = rounded(LABEL.w, LABEL.h, 0.2) as THREE.Shape;
  shape.holes = [slot(SLOT.y)];
  const teeth = Array.from({ length: 6 }, (_, i) => {
    const g = new THREE.BoxGeometry(0.13, 0.26, 0.42).toNonIndexed();
    g.translate(0, 0.46, 0);
    g.rotateZ((i * Math.PI) / 3);
    return g;
  });
  const hubRing = turned([[0.93, -0.24], [0.93, 0.24], [0.88, 0.28], [0.6, 0.28], [0.55, 0.23], [0.55, -0.23], [0.6, -0.28], [0.88, -0.28], [0.93, -0.24]], 40);
  const ringOnly = hubRing.index ? hubRing.toNonIndexed() : hubRing;
  // Five tiny screws, one merged shape each for the heads and the crosses. The
  // middle one is on the foot.
  const one = screw(0.13);
  const at = [[-4.76, 2.92, 0], [4.76, 2.92, 0], [-4.76, -2.92, 0], [4.76, -2.92, 0], [0, -2.42, PROUD]];
  const five = (g: THREE.BufferGeometry) => mergeGeometries(at.map(([x, y, z]) => (g.index ? g.toNonIndexed() : g.clone()).translate(x, y, z)))!;
  // The inside of the back half, seen between the reels; and the window over them.
  const inside = rounded(SLOT.w + 0.8, SLOT.h + 0.8, 0.5, 0, AXLE) as THREE.Shape;
  inside.holes = [-HUB, HUB].map((x) => round(x, AXLE, 0.62));
  const glass = rounded(SLOT.w, SLOT.h, SLOT.h / 2 - 0.001) as THREE.Shape;
  glass.holes = [-HUB, HUB].map((x) => round(x, 0, 0.97));
  parts = {
    screws: five(one.head),
    crosses: five(one.slot),
    shell: plate(10.04, 6.38, 0.3, 0.84, { bevel: 0.08, holes: [slot(AXLE), ...pins(0.04)], round: 8, bevels: 3 }),
    seam: plate(10.055, 6.395, 0.3, 0.022, { bevel: 0, holes: [slot(AXLE, -0.1), ...pins(0.1)], round: 8 }),
    foot: toCreasedNormals(new THREE.ExtrudeGeometry(foot, { depth: 0.84 + PROUD * 2 - 0.1, bevelThickness: 0.05, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 3, curveSegments: 14 }), 0.5),
    liner: new THREE.ShapeGeometry(inside, 24),
    pane: flatUv(new THREE.ShapeGeometry(glass, 24), SLOT.w, SLOT.h),
    hub: mergeGeometries([ringOnly, ...teeth])!,
    packs: [ring(0.92, 2.2, 72), ring(0.92, 1.42, 72)],
    label: flatUv(new THREE.ShapeGeometry(shape, 16), LABEL.w, LABEL.h),
    wound: woundTexture(),
    glare: glareTexture(),
  };
  return parts;
}

const STEEL = new THREE.MeshStandardMaterial({ color: "#cfcad8", roughness: 0.34, metalness: 0.9 });
const DARK = new THREE.MeshBasicMaterial({ color: "#3a3048" });

/**
 * A cassette, ten units wide, scaled by whoever places it. Its shell is tinted
 * plastic, as the good ones were. With nobody to be about, its label is left for
 * the caller to draw on.
 */
export function buildTape(d: Drifter | null, plastic: string, ready: () => void): { group: THREE.Group; reels: THREE.Object3D[]; front: THREE.Mesh } {
  const p = tapeParts();
  const group = new THREE.Group();
  const shell = new THREE.MeshPhysicalMaterial({ color: plastic, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const deep = new THREE.Color(plastic).lerp(new THREE.Color("#140f2a"), 0.72);
  const hubs = new THREE.MeshStandardMaterial({ color: "#f6efe2", roughness: 0.45 });
  const wound = new THREE.MeshPhysicalMaterial({ map: p.wound, roughness: 0.32, metalness: 0.35, anisotropy: 0.9, side: THREE.DoubleSide });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, z: number, y = 0) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(0, y, z);
    group.add(mesh);
    return mesh;
  };
  add(p.shell, shell, -0.42);
  // Two halves: the line where they meet.
  add(p.seam, new THREE.MeshStandardMaterial({ color: deep, roughness: 0.8 }), -0.011);
  add(p.foot, shell, -0.42 - PROUD + 0.05);
  add(p.liner, new THREE.MeshStandardMaterial({ color: deep, roughness: 0.6, side: THREE.DoubleSide }), -0.27);
  add(p.screws, STEEL, 0.415);
  add(p.crosses, DARK, 0.415);
  const reels = [-1, 1].map((s, i) => {
    const reel = new THREE.Group();
    reel.position.set(s * HUB, AXLE, 0);
    reel.add(new THREE.Mesh(p.hub, hubs), new THREE.Mesh(p.packs[i], wound));
    reel.children[1].position.z = 0.1;
    group.add(reel);
    return reel;
  });
  const pane = add(p.pane, new THREE.MeshBasicMaterial({ map: p.glare, transparent: true, depthWrite: false }), 0.4, AXLE);
  pane.renderOrder = 2;
  const [c] = canvas(LABEL.w * LABEL.px, Math.round(LABEL.h * LABEL.px));
  const map = colourTexture(c, 8);
  const paper = new THREE.MeshPhysicalMaterial({ map, roughness: 0.66 });
  const front = add(p.label, paper, 0.432, LABEL.y);
  add(p.label, paper, -0.432, LABEL.y).rotation.y = Math.PI;
  if (d) void loadArt(d).then((art) => {
    drawLabel(c, d, art);
    map.needsUpdate = true;
    ready();
  });
  return { group, reels, front };
}
