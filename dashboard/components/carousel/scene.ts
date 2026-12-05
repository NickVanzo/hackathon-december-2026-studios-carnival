import { Color, PerspectiveCamera, Scene, Vector2, WebGLRenderer } from "three";

import type { CarouselItem } from "@/components/carousel/media";
import { createRing, RING_RADIUS } from "@/components/carousel/panels";
import { createWater, type Water } from "@/components/carousel/water";

const BACKGROUND = "#030505";
const SPIN_RADIANS_PER_SECOND = 0.12;
const MAX_PIXEL_RATIO = 2;

function frame(camera: PerspectiveCamera, width: number, height: number): void {
  camera.aspect = width / height;
  camera.fov = camera.aspect < 1 ? 60 : 39;
  camera.updateProjectionMatrix();
}

interface Sizable {
  readonly renderer: WebGLRenderer;
  readonly camera: PerspectiveCamera;
  readonly water: Water;
}

function observeSize(host: HTMLElement, parts: Sizable): ResizeObserver {
  const { renderer, camera, water } = parts;
  const buffer = new Vector2();
  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(buffer);
    frame(camera, width, height);
    water.setSize(buffer.x / 2, buffer.y / 2);
  });
  observer.observe(host);
  return observer;
}

/** Mounts the water carousel into `host` and returns a function that tears it down. */
export function mountCarousel(host: HTMLElement, items: readonly CarouselItem[]): () => void {
  const bg = new Color(BACKGROUND);
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  host.appendChild(renderer.domElement);
  const scene = new Scene();
  scene.background = bg;
  const camera = new PerspectiveCamera(39, 1, 0.1, 60);
  camera.position.set(0, 0.9, 11.6);
  camera.lookAt(0, 0.25, 0);
  const ring = createRing(items, bg);
  const water = createWater(bg, RING_RADIUS);
  scene.add(ring.group, water.mesh);
  const observer = observeSize(host, { renderer, camera, water });
  const spin = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1;
  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    ring.group.rotation.y += dt * SPIN_RADIANS_PER_SECOND * spin;
    water.setTime(now / 1000);
    renderer.render(scene, camera);
  });

  return () => {
    renderer.setAnimationLoop(null);
    observer.disconnect();
    ring.dispose();
    water.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
