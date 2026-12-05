import { type Color, PlaneGeometry, ShaderMaterial } from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

import { WATER_SHADER } from "@/components/carousel/shaders";

const WATER_TINT = "#0b1a19";
const REFLECTION_REACH = 3;

export interface Water {
  readonly mesh: Reflector;
  readonly setTime: (seconds: number) => void;
  readonly setSize: (width: number, height: number) => void;
  readonly dispose: () => void;
}

/** Rippling reflective floor under the ring. */
export function createWater(bg: Color, ringRadius: number): Water {
  const geometry = new PlaneGeometry(60, 60);
  const mesh = new Reflector(geometry, {
    shader: WATER_SHADER,
    color: WATER_TINT,
    clipBias: 0.003,
    textureWidth: 1024,
    textureHeight: 1024,
  });
  mesh.rotation.x = -Math.PI / 2;
  if (!(mesh.material instanceof ShaderMaterial)) {
    throw new Error("Carousel: Reflector did not create a ShaderMaterial");
  }
  const { uniforms } = mesh.material;
  const time = uniforms["uTime"];
  const bgUniform = uniforms["uBg"];
  const ring = uniforms["uRing"];
  const reach = uniforms["uReach"];
  if (time === undefined || bgUniform === undefined || ring === undefined || reach === undefined) {
    throw new Error("Carousel: water shader is missing uTime, uBg, uRing or uReach");
  }
  bgUniform.value = bg;
  ring.value = ringRadius;
  reach.value = REFLECTION_REACH;
  return {
    mesh,
    setTime: (seconds) => {
      time.value = seconds;
    },
    setSize: (width, height) => mesh.getRenderTarget().setSize(width, height),
    dispose: () => {
      geometry.dispose();
      mesh.dispose();
    },
  };
}
