import {
  CanvasTexture,
  type Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  VideoTexture,
} from "three";

import type { CarouselItem } from "@/components/carousel/media";
import { PANEL_FRAGMENT, PANEL_VERTEX } from "@/components/carousel/shaders";

export const RING_RADIUS = 5;
const SEAM = 0.03;
const LIFT = 0.02;
const COPIES = 2;
const VIDEO_ASPECT = 16 / 9;
const WORD_CANVAS = { width: 1024, height: 576 };
const WORD_FONT_PX = 60;
const TAGLINE_FONT_PX = 30;

export interface Ring {
  readonly group: Group;
  readonly dispose: () => void;
}

function createVideo(src: string, isDisposed: () => boolean): HTMLVideoElement {
  const video = document.createElement("video");
  video.src = src;
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "auto";
  video.play().catch((err: unknown) => {
    if (isDisposed()) return;
    console.warn(`Carousel video ${src} did not autoplay: ${String(err)}`);
  });
  return video;
}

function fontFamily(): string {
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-montserrat");
  return family.trim() === "" ? "sans-serif" : family;
}

function drawWord(canvas: HTMLCanvasElement, item: CarouselItem, family: string): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("Carousel: 2D canvas context unavailable for keyword text");
  const centre = canvas.width / 2;
  const maxWidth = canvas.width * 0.8;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 60, 58, 0.45)";
  ctx.shadowBlur = 28;
  ctx.font = `500 ${WORD_FONT_PX}px ${family}`;
  ctx.letterSpacing = "0.08em";
  ctx.fillStyle = "#ffffff";
  const keywordY = canvas.height / 2 - TAGLINE_FONT_PX * 0.6;
  ctx.fillText(item.keyword.toUpperCase(), centre, keywordY, maxWidth);
  ctx.font = `400 ${TAGLINE_FONT_PX}px ${family}`;
  ctx.letterSpacing = "0.02em";
  ctx.fillStyle = "rgba(230, 251, 248, 0.85)";
  ctx.fillText(item.tagline, centre, canvas.height / 2 + WORD_FONT_PX * 0.6, maxWidth);
}

function createWordTexture(item: CarouselItem): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = WORD_CANVAS.width;
  canvas.height = WORD_CANVAS.height;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const family = fontFamily();
  drawWord(canvas, item, family);
  const fonts = [`500 ${WORD_FONT_PX}px ${family}`, `400 ${TAGLINE_FONT_PX}px ${family}`];
  void Promise.all(fonts.map((font) => document.fonts.load(font))).then(() => {
    drawWord(canvas, item, family);
    texture.needsUpdate = true;
  });
  return texture;
}

function createMaterial(
  video: VideoTexture,
  word: CanvasTexture,
  bg: Color,
  size: Vector2,
): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: PANEL_VERTEX,
    fragmentShader: PANEL_FRAGMENT,
    uniforms: {
      uVideo: { value: video },
      uWord: { value: word },
      uSize: { value: size },
      uBg: { value: bg },
      uFade: { value: new Vector2(11, 16) },
    },
    side: DoubleSide,
    transparent: true,
  });
}

/** One panel's slice of the band: `count` panels close the circle, separated by thin seams. */
function createPanelGeometry(count: number): { geometry: CylinderGeometry; size: Vector2 } {
  const arc = (Math.PI * 2) / count - SEAM / RING_RADIUS;
  const size = new Vector2(arc * RING_RADIUS, (arc * RING_RADIUS) / VIDEO_ASPECT);
  const r = RING_RADIUS;
  const geometry = new CylinderGeometry(r, r, size.y, 32, 1, true, -arc / 2, arc);
  return { geometry, size };
}

/** A curved band of video panels joined by thin seams, each with a keyword and tagline. */
export function createRing(items: readonly CarouselItem[], bg: Color): Ring {
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  const videos = items.map((item) => createVideo(item.src, isDisposed));
  const videoTextures = videos.map((video) => {
    const texture = new VideoTexture(video);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  });
  const wordTextures = items.map((item) => createWordTexture(item));
  const count = items.length * COPIES;
  const { geometry, size } = createPanelGeometry(count);
  const group = new Group();
  const materials: ShaderMaterial[] = [];
  for (let i = 0; i < count; i += 1) {
    const video = videoTextures[i % items.length];
    const word = wordTextures[i % items.length];
    if (video === undefined || word === undefined) continue;
    const material = createMaterial(video, word, bg, size);
    const mesh = new Mesh(geometry, material);
    mesh.rotation.y = (i / count) * Math.PI * 2;
    mesh.position.y = LIFT + size.y / 2;
    group.add(mesh);
    materials.push(material);
  }
  const dispose = (): void => {
    disposed = true;
    geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of [...videoTextures, ...wordTextures]) texture.dispose();
    for (const video of videos) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  };
  return { group, dispose };
}
