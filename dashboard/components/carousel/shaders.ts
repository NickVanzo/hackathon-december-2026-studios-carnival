export const PANEL_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vDepth;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

export const PANEL_FRAGMENT = /* glsl */ `
uniform sampler2D uVideo;
uniform sampler2D uWord;
uniform vec2 uSize;
uniform vec3 uBg;
uniform vec2 uFade;
varying vec2 vUv;
varying float vDepth;

float roundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  float d = roundedBox((vUv - 0.5) * uSize, uSize * 0.5, 0.04);
  float aa = fwidth(d);
  float alpha = 1.0 - smoothstep(-aa, aa, d);
  if (alpha <= 0.0) discard;

  vec3 color = texture2D(uVideo, vUv).rgb * 0.92;
  if (gl_FrontFacing) {
    vec4 word = texture2D(uWord, vUv);
    color = mix(color, word.rgb, word.a);
  } else {
    color = mix(color, uBg, 0.7);
  }

  color = mix(color, uBg, smoothstep(uFade.x, uFade.y, vDepth));
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}
`;

export const WATER_SHADER = {
  name: "WaterShader",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uTime: { value: 0 },
    uBg: { value: null },
    uRing: { value: 0 },
    uReach: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 color;
    uniform vec3 uBg;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uRing;
    uniform float uReach;
    varying vec4 vUv;
    varying vec3 vWorld;

    vec2 ripple(vec2 p, float t) {
      float x = sin(p.x * 3.1 + t * 1.3) + 0.6 * sin(p.y * 4.7 - t * 0.9)
        + 0.3 * sin((p.x + p.y) * 7.3 + t * 2.1);
      float y = cos(p.y * 3.7 - t * 1.1) + 0.6 * cos(p.x * 5.3 + t * 0.7)
        + 0.3 * cos((p.x - p.y) * 6.1 - t * 1.7);
      return vec2(x, y);
    }

    void main() {
      vec4 projected = vUv;
      projected.xy += ripple(vWorld.xz * 2.5, uTime) * 0.0035 * projected.w;
      vec3 reflection = texture2DProj(tDiffuse, projected).rgb;
      // The reflection fades out a short way from the band's base.
      float fromBand = abs(length(vWorld.xz) - uRing);
      float keep = 1.0 - smoothstep(0.0, uReach, fromBand);
      vec3 surface = mix(uBg, color, 0.45);
      vec3 water = mix(surface, mix(reflection, color, 0.3), keep);
      float horizon = smoothstep(6.0, 20.0, distance(vWorld, cameraPosition));
      gl_FragColor = vec4(mix(water, uBg, horizon), 1.0);
      #include <colorspace_fragment>
    }
  `,
};
