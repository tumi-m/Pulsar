/** What drifts round the record: sleeves, singles and cassettes. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { plate, ring, rounded, screw, turned } from "./parts";
import { canvas, colourTexture, drawLabel, LABEL, loadArt, SLOT, woundTexture } from "./textures";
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
  const [c, ctx] = canvas(size, size);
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

/** A twelve-inch sleeve, one unit square, its opening to the right. */
export function buildSleeve(d: Drifter, size: number, ready: (cover: HTMLCanvasElement) => void): { group: THREE.Group; front: THREE.Mesh } {
  card ??= plate(1, 1, 0.012, 0.022, { bevel: 0.006, bevels: 2, round: 4 });
  face ??= flatUv(new THREE.ShapeGeometry(rounded(0.99, 0.99, 0.009) as THREE.Shape, 4), 0.99, 0.99);
  const { ink } = sleeveFor(d.artist, d.title, d.genre);
  const group = new THREE.Group();
  const stock = new THREE.MeshStandardMaterial({ color: ink.stock, roughness: 0.82 });
  const body = new THREE.Mesh(card, stock);
  body.position.z = -0.011;
  const print = new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.62, clearcoat: 0.18, clearcoatRoughness: 0.3 });
  print.color.set(ink.stock);
  const front = new THREE.Mesh(face, print);
  front.position.z = 0.0125;
  const back = new THREE.Mesh(face, print);
  back.rotation.y = Math.PI;
  back.position.z = -0.0125;
  group.add(body, front, back);
  void dressed(d, size, true, (c) => {
    if (print.map) print.map.needsUpdate = true;
    else print.map = colourTexture(c, 8);
    print.color.set("#ffffff");
    print.needsUpdate = true;
    // The board's cut edge shows what was printed round it, a little darker.
    const [, dot] = canvas(1, 1);
    try {
      dot.drawImage(c, 0, 0, 1, 1);
      const [r, g, b] = dot.getImageData(0, 0, 1, 1).data;
      stock.color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).multiplyScalar(0.7);
    } catch {
      stock.color.set("#4a4358");
    }
    ready(c);
  });
  return { group, front };
}

interface TapeParts {
  screws: THREE.BufferGeometry;
  crosses: THREE.BufferGeometry;
  shell: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  hub: THREE.BufferGeometry;
  packs: [THREE.BufferGeometry, THREE.BufferGeometry];
  label: THREE.BufferGeometry;
  wound: THREE.Texture;
}
let parts: TapeParts | null = null;
const HUB = 2.125;
const slot = () => rounded(SLOT.w, SLOT.h, SLOT.h / 2 - 0.001, 0, SLOT.y, new THREE.Path());

function tapeParts(): TapeParts {
  if (parts) return parts;
  const foot = new THREE.Shape();
  foot.moveTo(-3.6, -3.19);
  foot.lineTo(3.6, -3.19);
  foot.lineTo(3.44, -2.72);
  foot.lineTo(-3.44, -2.72);
  const shape = rounded(LABEL.w, LABEL.h, 0.2) as THREE.Shape;
  shape.holes = [slot()];
  const teeth = Array.from({ length: 6 }, (_, i) => {
    const g = new THREE.BoxGeometry(0.13, 0.26, 0.42).toNonIndexed();
    g.translate(0, 0.46, 0);
    g.rotateZ((i * Math.PI) / 3);
    return g;
  });
  const hubRing = turned([[0.93, -0.24], [0.93, 0.24], [0.88, 0.28], [0.6, 0.28], [0.55, 0.23], [0.55, -0.23], [0.6, -0.28], [0.88, -0.28], [0.93, -0.24]], 40);
  const ringOnly = hubRing.index ? hubRing.toNonIndexed() : hubRing;
  // Five tiny screws, one merged shape each for the heads and the crosses.
  const one = screw(0.13);
  const at = [[-4.76, 2.92], [4.76, 2.92], [-4.76, -2.92], [4.76, -2.92], [0, -2.96]];
  const five = (g: THREE.BufferGeometry) => mergeGeometries(at.map(([x, y]) => (g.index ? g.toNonIndexed() : g.clone()).translate(x, y, 0)))!;
  parts = {
    screws: five(one.head),
    crosses: five(one.slot),
    shell: plate(10.04, 6.38, 0.3, 0.84, { bevel: 0.08, holes: [slot()], round: 8, bevels: 3 }),
    foot: new THREE.ExtrudeGeometry(foot, { depth: 1, bevelThickness: 0.03, bevelSize: 0.03, bevelOffset: -0.03, bevelSegments: 1 }),
    hub: mergeGeometries([ringOnly, ...teeth])!,
    packs: [ring(0.92, 2.34, 72), ring(0.92, 1.42, 72)],
    label: flatUv(new THREE.ShapeGeometry(shape, 16), LABEL.w, LABEL.h),
    wound: woundTexture(),
  };
  return parts;
}

/** A cassette, ten units wide, scaled by whoever places it. Its shell is tinted plastic, as the good ones were. */
const STEEL = new THREE.MeshStandardMaterial({ color: "#cfcad8", roughness: 0.34, metalness: 0.9 });
const DARK = new THREE.MeshBasicMaterial({ color: "#3a3048" });

/** A cassette. With nobody to be about, its label is left for the caller to draw on. */
export function buildTape(d: Drifter | null, plastic: string, ready: () => void): { group: THREE.Group; reels: THREE.Object3D[]; front: THREE.Mesh } {
  const p = tapeParts();
  const group = new THREE.Group();
  const shell = new THREE.MeshPhysicalMaterial({ color: plastic, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const hubs = new THREE.MeshStandardMaterial({ color: "#f6efe2", roughness: 0.45 });
  const wound = new THREE.MeshPhysicalMaterial({ map: p.wound, roughness: 0.32, metalness: 0.35, anisotropy: 0.9, side: THREE.DoubleSide });
  const body = new THREE.Mesh(p.shell, shell);
  body.position.z = -0.42;
  const foot = new THREE.Mesh(p.foot, shell);
  foot.position.z = -0.5;
  group.add(body, foot);
  // The middle one is on the raised foot, the others on the shell.
  for (const [g, m] of [[p.screws, STEEL], [p.crosses, DARK]] as const) {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.z = 0.415;
    group.add(mesh);
  }
  const reels = [-1, 1].map((s, i) => {
    const reel = new THREE.Group();
    reel.position.set(s * HUB, SLOT.y, 0);
    reel.add(new THREE.Mesh(p.hub, hubs), new THREE.Mesh(p.packs[i], wound));
    reel.children[1].position.z = 0.1;
    group.add(reel);
    return reel;
  });
  const [c] = canvas(LABEL.w * LABEL.px, LABEL.h * LABEL.px);
  const map = colourTexture(c, 8);
  const paper = new THREE.MeshPhysicalMaterial({ map, roughness: 0.66 });
  const front = new THREE.Mesh(p.label, paper);
  front.position.z = 0.432;
  const back = new THREE.Mesh(p.label, paper);
  back.rotation.y = Math.PI;
  back.position.z = -0.432;
  group.add(front, back);
  if (d) void loadArt(d).then((art) => {
    drawLabel(c, d, art);
    map.needsUpdate = true;
    ready();
  });
  return { group, reels, front };
}
