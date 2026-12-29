import { cross, normalize, type Vec } from "./camera";

// A small twin-jet: nose along +x, wings along y, tail fin along +z.
// Interleaved position, normal, colour.
export function airlinerMesh() {
  const data: number[] = [];
  const white: Vec = [0.96, 0.97, 1], grey: Vec = [0.66, 0.7, 0.78], tip: Vec = [0.9, 0.94, 1];

  function triangle(points: Vec[], normals: Vec[], colour: Vec) {
    points.forEach((p, i) => data.push(...p, ...normals[i], ...colour));
  }

  function tube(profile: [number, number, number?][], offset: Vec, paint: () => Vec) {
    const sides = 16;
    const at = (ring: number, side: number): Vec => {
      const [x, r, lift = 0] = profile[ring], a = side / sides * Math.PI * 2;
      return [x + offset[0], Math.sin(a) * r + offset[1], Math.cos(a) * r + lift + offset[2]];
    };
    const normal = (ring: number, side: number): Vec => {
      const a = side / sides * Math.PI * 2;
      const before = profile[Math.max(0, ring - 1)], after = profile[Math.min(profile.length - 1, ring + 1)];
      return normalize([(after[1] - before[1]) / Math.max(0.01, before[0] - after[0]), Math.sin(a), Math.cos(a)]);
    };
    for (let ring = 0; ring < profile.length - 1; ring++) {
      for (let side = 0; side < sides; side++) {
        const quad = [[ring, side], [ring + 1, side], [ring + 1, side + 1], [ring, side + 1]] as const;
        for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) {
          const corners = [quad[a], quad[b], quad[c]];
          triangle(corners.map(q => at(...q)), corners.map(q => normal(...q)), paint());
        }
      }
    }
  }

  // Extrude a flat outline symmetrically along its thin axis.
  function slab(outline: Vec[], thickness: Vec, colour: Vec) {
    const front = outline.map(p => p.map((v, i) => v + thickness[i]) as Vec);
    const back = outline.map(p => p.map((v, i) => v - thickness[i]) as Vec);
    const face = normalize(thickness), reverse = face.map(v => -v) as Vec;
    for (let i = 1; i < outline.length - 1; i++) {
      triangle([front[0], front[i], front[i + 1]], [face, face, face], colour);
      triangle([back[0], back[i + 1], back[i]], [reverse, reverse, reverse], colour);
    }
    for (let i = 0; i < outline.length; i++) {
      const j = (i + 1) % outline.length;
      const edge = normalize(cross(outline[j].map((v, k) => v - outline[i][k]) as Vec, face));
      triangle([front[i], back[i], back[j]], [edge, edge, edge], colour);
      triangle([front[i], back[j], front[j]], [edge, edge, edge], colour);
    }
  }

  tube([[1, 0.004, -0.02], [0.97, 0.04, -0.015], [0.9, 0.075, -0.006], [0.78, 0.1], [0.6, 0.107], [-0.4, 0.107],
    [-0.65, 0.085, 0.02], [-0.85, 0.05, 0.05], [-1, 0.012, 0.075]], [0, 0, 0], () => white);
  for (const s of [-1, 1]) {
    const mix = (a: Vec, b: Vec, t: number) => a.map((v, i) => v + (b[i] - v) * t) as Vec;
    const rootFront: Vec = [0.3, 0.08 * s, -0.04], rootBack: Vec = [-0.16, 0.08 * s, -0.04];
    const tipFront: Vec = [-0.24, 0.98 * s, 0.07], tipBack: Vec = [-0.38, 0.98 * s, 0.07];
    const front = mix(rootFront, tipFront, 0.86), back = mix(rootBack, tipBack, 0.86);
    slab([rootFront, front, back, rootBack], [0, 0, 0.013], white);
    slab([front, tipFront, tipBack, back], [0, 0, 0.011], tip);
    slab([[-0.72, 0.03 * s, 0.05], [-0.95, 0.37 * s, 0.08], [-1.04, 0.37 * s, 0.08], [-0.92, 0.03 * s, 0.05]], [0, 0, 0.01], white);
    tube([[0.16, 0.035], [0.13, 0.052], [-0.02, 0.05], [-0.1, 0.028]], [0.06, 0.34 * s, -0.085], () => grey);
  }
  slab([[-0.62, 0, 0.09], [-0.9, 0, 0.38], [-1.03, 0, 0.38], [-0.95, 0, 0.07]], [0, 0.011, 0], tip);
  return new Float32Array(data);
}
