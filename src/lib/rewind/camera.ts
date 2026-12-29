// Earth-centred camera shared by the terrain shader and the 2D overlay. The
// Earth has radius 1; screen units are the 1080 × 1920 film, at any canvas size.
export type Vec = [number, number, number];
export type View = { target: Vec; dist: number; pitch: number; heading?: number };
export type Camera = ReturnType<typeof createCamera>;

export const EARTH_KM = 6371;
export const CENTER_X = 540;
export const CENTER_Y = 900;
export const FOCAL = 960 / Math.tan(20 * Math.PI / 180);

export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export const add = (a: Vec, b: Vec, scale = 1): Vec => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
export const normalize = (a: Vec): Vec => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

export function unit(lon: number, lat: number, radius = 1): Vec {
  const x = lon * Math.PI / 180, y = lat * Math.PI / 180;
  return [Math.cos(y) * Math.cos(x) * radius, Math.cos(y) * Math.sin(x) * radius, Math.sin(y) * radius];
}

// Look at a point on the surface. A heading of 0 puts north up, and turns
// clockwise like a compass. A pitch of 0 looks straight down; larger angles
// bring the horizon into frame.
export function createCamera({ target, dist, pitch, heading = 0 }: View) {
  const up = normalize(target);
  const east = normalize(Math.hypot(up[0], up[1]) < 1e-6 ? [0, 1, 0] : [-up[1], up[0], 0]);
  const pole = cross(up, east);
  const north = add(add([0, 0, 0], pole, Math.cos(heading)), east, Math.sin(heading));
  const right = add(add([0, 0, 0], east, Math.cos(heading)), pole, -Math.sin(heading));
  const eye = add(add(up, up, dist * Math.cos(pitch)), north, -dist * Math.sin(pitch));
  const forward = normalize(add(up, eye, -1));
  const top = cross(right, forward);

  function project(point: Vec) {
    const ray = add(point, eye, -1);
    const depth = dot(ray, forward);
    const length = Math.hypot(...ray);
    // Hidden when the sight line meets the sphere before reaching the point.
    const nearest = -dot(eye, ray) / length;
    const miss = dot(eye, eye) - nearest * nearest;
    const visible = depth > 0 && (nearest >= length || nearest <= 0 || miss >= 0.9995);
    const scale = FOCAL / Math.max(depth, 1e-6);
    return { x: CENTER_X + dot(ray, right) * scale, y: CENTER_Y - dot(ray, top) * scale, visible, scale };
  }
  return { eye, forward, right, top, altitude: Math.hypot(...eye) - 1, project };
}

// Zoom in log space so a dive from orbit feels constant, not front-loaded.
export function blendViews(a: View, b: View, t: number): View {
  return {
    target: normalize([0, 1, 2].map(i => a.target[i] + (b.target[i] - a.target[i]) * t) as Vec),
    dist: Math.exp(Math.log(a.dist) + (Math.log(b.dist) - Math.log(a.dist)) * t),
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    heading: (a.heading ?? 0) + ((b.heading ?? 0) - (a.heading ?? 0)) * t,
  };
}
