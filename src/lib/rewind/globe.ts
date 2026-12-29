import { airlinerMesh } from "./airliner";
import { CENTER_X, CENTER_Y, cross, FOCAL, normalize, type Camera, type Vec } from "./camera";

export const TILE_COLS = 10;
export const TILE_ROWS = 5;
// Vertical exaggeration: the full height range as a fraction of Earth's radius.
export const RELIEF = 0.0042;
const TILE = 2168;

export type GlobeTextures = {
  earth: TexImageSource; height: TexImageSource;
  tiles?: Map<number, TexImageSource>;
};

const TERRAIN = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform vec2 uSize;
uniform vec3 uEye, uForward, uRight, uTop;
uniform float uFade;
uniform sampler2D uEarth, uHeight;
uniform sampler2DArray uTiles;
uniform int uLayer[${TILE_COLS * TILE_ROWS}];
out vec4 outColor;
const float PI = 3.14159265359;

vec2 mapUv(vec3 p) {
  return vec2(atan(p.y, p.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(p.z / length(p), -1.0, 1.0)) / PI);
}
float ground(vec3 p) { return 1.0 + ${RELIEF.toFixed(5)} * textureLod(uHeight, mapUv(p), 0.0).r; }
// Longitude jumps by one whole turn at the date line; take the short way.
vec2 seam(vec2 d) { return vec2(d.x - floor(d.x + 0.5), d.y); }

vec3 surface(vec2 uv, vec2 gx, vec2 gy) {
  vec3 base = textureGrad(uEarth, uv, gx, gy).rgb;
  vec2 cell = vec2(fract(uv.x), clamp(uv.y, 0.0, 0.99999)) * vec2(${TILE_COLS}.0, ${TILE_ROWS}.0);
  int layer = uLayer[int(cell.y) * ${TILE_COLS} + int(cell.x)];
  if (layer < 0) return base;
  float texels = max(length(gx), length(gy)) * 21600.0;
  float far = smoothstep(5.0, 11.0, texels);
  if (far >= 1.0) return base;
  vec2 grid = vec2(${TILE_COLS}.0, ${TILE_ROWS}.0) * ${(2160 / TILE).toFixed(8)};
  vec2 local = (fract(cell) * 2160.0 + 4.0) / ${TILE}.0;
  return mix(textureGrad(uTiles, vec3(local, float(layer)), gx * grid, gy * grid).rgb, base, far);
}

float star(vec3 d) {
  vec3 cell = floor(d * 190.0);
  float n = fract(sin(dot(cell, vec3(12.99, 78.23, 37.72))) * 43758.55);
  float spot = 1.0 - smoothstep(0.08, 0.42, length(fract(d * 190.0) - 0.5));
  return step(0.9965, n) * spot * (0.25 + 0.75 * fract(n * 7919.0));
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) * 1080.0 / uSize.x;
  vec3 d = normalize(uForward * ${FOCAL.toFixed(4)} + uRight * (px.x - ${CENTER_X}.0) + uTop * (${CENTER_Y}.0 - px.y));
  float b = dot(uEye, d);
  float c = dot(uEye, uEye) - 1.0;
  float disc = b * b - c;
  // Distance above the limb drives both the thin rim and the wider glow.
  float limb = sqrt(max(0.0, dot(uEye, uEye) - b * b)) - 1.0;
  float reach = clamp(sqrt(c) * 0.5, 0.35, 1.0);
  vec3 sky = vec3(star(d)) * 0.8;
  sky += vec3(0.5, 0.74, 0.94) * exp(-max(limb, 0.0) / (0.005 * reach)) * 0.55;
  sky += vec3(0.13, 0.32, 0.56) * exp(-max(limb, 0.0) / (0.021 * reach)) * 0.6;
  sky += vec3(0.02, 0.07, 0.16) * exp(-max(limb, 0.0) / (0.07 * reach)) * 0.5;

  // Evaluate derivatives outside the branch, from the smooth sphere, so
  // mountain silhouettes don't pick the wrong mip level.
  float smoothT = -b - sqrt(max(disc, 0.0));
  vec3 ball = uEye + d * smoothT;
  vec2 uv = mapUv(ball);
  vec2 gx = seam(dFdx(uv)), gy = seam(dFdy(uv));
  vec3 color = sky;
  if (disc > 0.0 && b < 0.0) {
    vec3 hit = ball;
    if (uEye.x * uEye.x + uEye.y * uEye.y + uEye.z * uEye.z < 5.0) {
      float shell = 1.0 + ${RELIEF.toFixed(5)};
      float from = max(0.0, -b - sqrt(b * b - dot(uEye, uEye) + shell * shell));
      float low = from, high = smoothT;
      for (int i = 1; i <= 26; i++) {
        float t = mix(from, smoothT, float(i) / 26.0);
        vec3 p = uEye + d * t;
        if (length(p) < ground(p)) { high = t; break; }
        low = t;
      }
      for (int i = 0; i < 5; i++) {
        float t = 0.5 * (low + high);
        vec3 p = uEye + d * t;
        if (length(p) < ground(p)) high = t; else low = t;
      }
      hit = uEye + d * high;
    }
    vec3 n = normalize(ball);
    float facing = clamp(dot(n, -d), 0.0, 1.0);
    color = surface(mapUv(hit), gx, gy);
    // Grey-blue dusk air thickens towards the horizon, then turns to a pale rim.
    float air = 1.0 - facing;
    color = mix(color, vec3(0.2, 0.27, 0.32), 0.7 * smoothstep(0.3, 1.0, air));
    color = mix(color, vec3(0.3, 0.52, 0.74), 0.75 * pow(air, 4.5));
    color = mix(sky, color, smoothstep(0.0, 0.0022, sqrt(disc)));
  }
  vec2 edge = (px - vec2(540.0, 900.0)) / vec2(980.0, 1300.0);
  color *= 1.0 - 0.5 * smoothstep(0.15, 0.95, dot(edge, edge));
  // One level of noise hides banding in the glow after H.264 compression.
  color += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  outColor = vec4(color * uFade, 1.0);
}`;

const JET_VERTEX = `#version 300 es
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
uniform vec3 uCenter, uX, uY, uZ, uEye, uForward, uRight, uTop;
uniform float uScale, uHeightPx;
out vec3 vNormal, vColor, vRay;
void main() {
  vec3 world = uCenter + (uX * aPosition.x + uY * aPosition.y + uZ * aPosition.z) * uScale;
  vec3 ray = world - uEye;
  float depth = dot(ray, uForward);
  vec2 px = vec2(${CENTER_X}.0, ${CENTER_Y}.0) + vec2(dot(ray, uRight), -dot(ray, uTop)) * ${FOCAL.toFixed(4)} / depth;
  float middle = dot(uCenter - uEye, uForward);
  gl_Position = vec4(px.x / 540.0 - 1.0, 1.0 - 2.0 * px.y / uHeightPx, (depth - middle) / (uScale * 2.5), 1.0);
  vNormal = uX * aNormal.x + uY * aNormal.y + uZ * aNormal.z;
  vColor = aColor;
  vRay = ray;
}`;

const JET_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal, vColor, vRay;
uniform vec3 uRight, uTop, uForward;
uniform float uAlpha;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  vec3 light = normalize(uTop * 0.75 - uRight * 0.5 - uForward * 0.55);
  float shine = pow(max(0.0, dot(reflect(normalize(vRay), n), light)), 24.0);
  vec3 color = vColor * (0.74 + 0.4 * max(0.0, dot(n, light))) + shine * 0.2;
  outColor = vec4(min(color, 1.0) * uAlpha, uAlpha);
}`;

const SCREEN = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`;

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const logs = gl.getAttachedShaders(program)!.map(shader => gl.getShaderInfoLog(shader));
    throw new Error(`webgl: ${logs.join("\n") || gl.getProgramInfoLog(program)}`);
  }
  const locations = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    at(name: string) {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name)!;
    },
  };
}

function setup(textures: GlobeTextures) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) throw new Error("webgl");
  const terrain = build(gl, SCREEN, TERRAIN);
  const jet = build(gl, JET_VERTEX, JET_FRAGMENT);
  const anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");
  const quality = anisotropic ? Math.min(8, gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  function filter(target: number, mips: boolean) {
    gl!.texParameteri(target, gl!.TEXTURE_WRAP_S, target === gl!.TEXTURE_2D ? gl!.REPEAT : gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(target, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(target, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
    gl!.texParameteri(target, gl!.TEXTURE_MIN_FILTER, mips ? gl!.LINEAR_MIPMAP_LINEAR : gl!.LINEAR);
    if (mips && anisotropic) gl!.texParameterf(target, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, quality);
  }
  for (const [slot, image, single] of [[0, textures.earth, false], [1, textures.height, true]] as const) {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    if (single) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    filter(gl.TEXTURE_2D, !single);
    if (!single) gl.generateMipmap(gl.TEXTURE_2D);
  }
  const layers = new Int32Array(TILE_COLS * TILE_ROWS).fill(-1);
  const tiles = [...textures.tiles ?? []];
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
  const size = tiles.length ? TILE : 1;
  // Four levels are enough: anything further away samples the whole-globe map.
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, tiles.length ? 5 : 1, gl.RGBA8, size, size, Math.max(1, tiles.length));
  tiles.forEach(([index, image], layer) => {
    layers[index] = layer;
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, TILE, TILE, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  filter(gl.TEXTURE_2D_ARRAY, tiles.length > 0);
  if (tiles.length) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);

  gl.useProgram(terrain.program);
  ["uEarth", "uHeight", "uTiles"].forEach((name, slot) => gl.uniform1i(terrain.at(name), slot));
  gl.uniform1iv(terrain.at("uLayer"), layers);
  const mesh = airlinerMesh();
  const empty = gl.createVertexArray(), plane = gl.createVertexArray();
  gl.bindVertexArray(plane);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
  }
  return { canvas, gl, terrain, jet, empty, plane, count: mesh.length / 9 };
}

export function createGlobe(textures: GlobeTextures) {
  // Build on first draw. If the browser drops the GPU context, or the
  // component releases it, the next frame quietly starts a new one.
  let state: ReturnType<typeof setup> | null = null;

  function begin(ctx: CanvasRenderingContext2D) {
    if (!state || state.gl.isContextLost()) state = setup(textures);
    const { width, height } = ctx.canvas;
    if (state.canvas.width !== width || state.canvas.height !== height) {
      state.canvas.width = width;
      state.canvas.height = height;
    }
    state.gl.viewport(0, 0, width, height);
    return state;
  }
  function aim(gl: WebGL2RenderingContext, program: ReturnType<typeof build>, camera: Camera) {
    gl.useProgram(program.program);
    gl.uniform3fv(program.at("uEye"), camera.eye);
    gl.uniform3fv(program.at("uForward"), camera.forward);
    gl.uniform3fv(program.at("uRight"), camera.right);
    gl.uniform3fv(program.at("uTop"), camera.top);
  }
  return {
    terrain(ctx: CanvasRenderingContext2D, camera: Camera, fade = 1) {
      const { canvas, gl, terrain, empty } = begin(ctx);
      aim(gl, terrain, camera);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(empty);
      gl.uniform2f(terrain.at("uSize"), canvas.width, canvas.height);
      gl.uniform1f(terrain.at("uFade"), fade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.drawImage(canvas, 0, 0, 1080, 1920);
    },
    airliner(ctx: CanvasRenderingContext2D, camera: Camera, center: Vec, heading: Vec, pixels: number, bank: number, alpha: number) {
      const { canvas, gl, jet, plane, count } = begin(ctx);
      aim(gl, jet, camera);
      const up = normalize(center);
      const x = normalize(heading), left = normalize(cross(up, x)), lift = cross(x, left);
      const y = normalize(left.map((v, i) => v * Math.cos(bank) + lift[i] * Math.sin(bank)) as Vec);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(plane);
      gl.uniform3fv(jet.at("uCenter"), center);
      gl.uniform3fv(jet.at("uX"), x);
      gl.uniform3fv(jet.at("uY"), y);
      gl.uniform3fv(jet.at("uZ"), cross(x, y));
      gl.uniform1f(jet.at("uScale"), pixels / camera.project(center).scale);
      gl.uniform1f(jet.at("uHeightPx"), 1920);
      gl.uniform1f(jet.at("uAlpha"), alpha);
      gl.drawArrays(gl.TRIANGLES, 0, count);
      ctx.drawImage(canvas, 0, 0, 1080, 1920);
    },
    dispose() {
      state?.gl.getExtension("WEBGL_lose_context")?.loseContext();
      state = null;
    },
  };
}
