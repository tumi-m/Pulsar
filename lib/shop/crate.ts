/** The crate: slatted pine, nailed at the corners, its name burned into the front. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { plate } from "@/lib/orbit/parts";
import { canvas, colourTexture } from "@/lib/orbit/textures";
import { sequence } from "@/lib/sleeve";
import { CRATE } from "./places";

/** Pine, sawn along the grain: `u` runs the length of a board. Colour, and the same drawn as height. */
function pine(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const [w, h] = [1024, 512];
  const [c, ctx] = canvas(w, h);
  const [b, bump] = canvas(w, h);
  const rnd = sequence(41);
  ctx.fillStyle = "#d3a184";
  ctx.fillRect(0, 0, w, h);
  bump.fillStyle = "#9a9a9a";
  bump.fillRect(0, 0, w, h);
  // Broad bands of early and late wood.
  for (let i = 0; i < 26; i++) {
    const y = rnd() * h;
    const t = 8 + rnd() * 40;
    const g = ctx.createLinearGradient(0, y - t, 0, y + t);
    const dark = rnd() > 0.45;
    const ink = dark ? "126,72,66" : "240,205,172";
    g.addColorStop(0, `rgba(${ink},0)`);
    g.addColorStop(0.5, `rgba(${ink},${0.1 + rnd() * 0.14})`);
    g.addColorStop(1, `rgba(${ink},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, y - t, w, t * 2);
  }
  const knots = Array.from({ length: 5 }, () => ({ x: rnd() * w, y: 30 + rnd() * (h - 60), r: 5 + rnd() * 8 }));
  // The grain goes round the knots.
  const line = (y0: number, wave: number, at: number) => {
    const path = new Path2D();
    for (let x = 0; x <= w; x += 8) {
      let y = y0 + Math.sin(x * 0.004 + at) * wave + Math.sin(x * 0.013 + at * 3) * wave * 0.3;
      for (const k of knots) {
        const d = (x - k.x) / (k.r * 5.5);
        const off = y - k.y;
        y += Math.sign(off || 1) * k.r * 1.5 * Math.exp(-d * d) * Math.exp(-Math.abs(off) / (k.r * 3.4));
      }
      if (x) path.lineTo(x, y);
      else path.moveTo(x, y);
    }
    return path;
  };
  for (let i = 0; i < 230; i++) {
    const p = line((i / 230) * h + (rnd() - 0.5) * 5, 2 + rnd() * 3, i * 0.05);
    const a = rnd() ** 2 * 0.42;
    ctx.strokeStyle = `rgba(104,52,54,${a})`;
    ctx.lineWidth = 0.6 + rnd() * 1.3;
    ctx.stroke(p);
    bump.strokeStyle = `rgba(20,20,20,${a * 0.9})`;
    bump.lineWidth = ctx.lineWidth;
    bump.stroke(p);
  }
  for (const k of knots) {
    for (let r = k.r * 1.6; r > 0.5; r -= 1.5) {
      ctx.beginPath();
      ctx.ellipse(k.x, k.y, r * 1.35, r, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(78,34,40,${0.2 + 0.5 * (1 - r / (k.r * 1.6))})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  // Pores: short dark flecks along the grain.
  for (let i = 0; i < 1500; i++) {
    const [x, y, l] = [rnd() * w, rnd() * h, 4 + rnd() * 16];
    ctx.fillStyle = `rgba(92,44,48,${0.08 + rnd() * 0.16})`;
    ctx.fillRect(x, y, l, 0.9);
    bump.fillStyle = "rgba(0,0,0,0.25)";
    bump.fillRect(x, y, l, 1);
  }
  const map = colourTexture(c, 12);
  const height = new THREE.CanvasTexture(b);
  height.anisotropy = 8;
  for (const t of [map, height]) t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  return { map, bump: height };
}

/** What a hot iron leaves: the name, and a ring round nothing much. */
function brand(name: string): { map: THREE.CanvasTexture; ratio: number } {
  const [c, ctx] = canvas(1024, 170);
  const face = getComputedStyle(document.body).fontFamily || "Archivo, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let px = 104;
  const set = () => (ctx.font = `600 expanded ${px}px ${face}`);
  set();
  while (px > 44 && ctx.measureText(name).width > 960) {
    px -= 4;
    set();
  }
  let text = name;
  if (ctx.measureText(name).width > 990) {
    while (text.length > 2 && ctx.measureText(`${text}…`).width > 990) text = text.slice(0, -1).trimEnd();
    text += "…";
  }
  // Scorched round the edges, darkest in the letters.
  ctx.shadowColor = "rgba(84,32,26,0.85)";
  ctx.shadowBlur = 13;
  ctx.fillStyle = "rgba(58,22,26,0.9)";
  ctx.fillText(text, 512, 90);
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(34,12,20,0.75)";
  ctx.fillText(text, 512, 90);
  // The iron never sits quite flat.
  const rnd = sequence(text.length + 5);
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.3})`;
    ctx.beginPath();
    ctx.ellipse(rnd() * 1024, rnd() * 170, 6 + rnd() * 34, 1 + rnd() * 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return { map: colourTexture(c, 12), ratio: 1024 / 170 };
}

const BOARD = 0.19;
const BETWEEN = (CRATE.h - BOARD * 3) / 2;
/** A slot to lift it by, in the top board at each side. */
const handle = (len: number) => {
  const p = new THREE.Path();
  const [w, h] = [Math.min(0.42, len * 0.3), 0.075];
  p.absarc(w / 2, 0.004, h / 2, -Math.PI / 2, Math.PI / 2, false);
  p.absarc(-w / 2, 0.004, h / 2, Math.PI / 2, Math.PI * 1.5, false);
  p.closePath();
  return p;
};

/** Its origin is the middle of its floor, inside: sleeves stand at y = 0. */
export function buildCrate(name: string): THREE.Group {
  const group = new THREE.Group();
  const rnd = sequence(9);
  const { w, d, h, wall } = CRATE;
  const boards: THREE.BufferGeometry[] = [];
  const nails: THREE.BufferGeometry[] = [];
  const nail = new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 14).rotateX(Math.PI / 2);

  /** One board, `len` along x, moved into place by `put`; its own piece of the plank, and its own colour. */
  const board = (len: number, tall: number, thick: number, put: THREE.Matrix4, hole?: THREE.Path) => {
    const g = plate(len, tall, 0.012, thick, { bevel: 0.007, bevels: 2, round: 3, holes: hole ? [hole] : [] });
    g.translate(0, 0, -thick / 2);
    const [u0, v0] = [rnd() * 3, rnd() * 4];
    const tint = 0.86 + rnd() * 0.2;
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      // Edges take the same grain, a step across.
      uv.setXY(i, u0 + pos.getX(i) * 0.62, v0 + (pos.getY(i) + pos.getZ(i)) * 1.24);
      col.set([tint, tint * (0.97 + rnd() * 0.004), tint * 0.98], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    boards.push((g.index ? g.toNonIndexed() : g).applyMatrix4(put));
  };
  const at = (x: number, y: number, z: number, turn = 0) => new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY(turn));

  const wide = w + wall * 2;
  for (let i = 0; i < 3; i++) {
    const y = BOARD / 2 + i * (BOARD + BETWEEN);
    for (const s of [1, -1]) {
      // Front and back, over the ends of the sides.
      const z = s * (d / 2 + wall / 2);
      board(wide + 0.012, BOARD, wall, at(0, y, z, s > 0 ? 0 : Math.PI));
      for (const x of [-1, 1]) for (const n of [-0.045, 0.045]) nails.push(nail.clone().translate(x * (wide / 2 - 0.03), y + n, z + s * (wall / 2 + 0.001)));
      // The sides.
      board(d, BOARD, wall, at(s * (w / 2 + wall / 2), y, 0, (s * Math.PI) / 2), i === 2 ? handle(d) : undefined);
    }
  }
  // A post in each corner, inside, for the nails to go into.
  for (const x of [-1, 1]) for (const z of [-1, 1]) board(h - 0.05, 0.075, 0.075, new THREE.Matrix4().makeTranslation(x * (w / 2 - 0.038), h / 2 - 0.02, z * (d / 2 - 0.038)).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2)));
  // The floor: four boards with a finger between.
  for (let i = 0; i < 4; i++) board(wide, d / 4 - 0.02, 0.045, new THREE.Matrix4().makeTranslation(0, -0.0235, (i - 1.5) * (d / 4)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)));

  const { map, bump } = pine();
  const wood = new THREE.Mesh(mergeGeometries(boards)!, new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.6, vertexColors: true, roughness: 0.78 }));
  const heads = new THREE.Mesh(mergeGeometries(nails)!, new THREE.MeshStandardMaterial({ color: "#5b5566", roughness: 0.42, metalness: 0.85 }));
  wood.castShadow = wood.receiveShadow = heads.receiveShadow = true;
  wood.name = "wood";
  const mark = brand(name);
  const across = w * 0.72;
  const burned = new THREE.Mesh(new THREE.PlaneGeometry(across, across / mark.ratio), new THREE.MeshStandardMaterial({ map: mark.map, transparent: true, roughness: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  burned.position.set(0, BOARD / 2 + BOARD + BETWEEN, d / 2 + wall + 0.0015);
  burned.receiveShadow = true;
  group.add(wood, heads, burned);
  return group;
}

/** The dark under it: a rounded box, soft at the edges. */
export function buildShade(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const [c, ctx] = canvas(256, 256);
  ctx.filter = "blur(17px)";
  ctx.fillStyle = "#000";
  ctx.fillRect(62, 62, 132, 132);
  ctx.filter = "none";
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: "#05020f", transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}
