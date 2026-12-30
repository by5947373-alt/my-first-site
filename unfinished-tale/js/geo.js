// 幾何累加器：所有靜態物件都直接寫入世界座標，合併成少數幾個 mesh，
// 並在頂點上預先算好燈光（見 bake），因此燭火與窗光的數量不受即時光源限制。
import * as THREE from 'three';

const v = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();

export class Geo {
  constructor() { this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.m = new THREE.Matrix4(); this.base = new THREE.Matrix4(); }

  vert(x, y, z, nx, ny, nz, u, w, c) {
    v.set(x, y, z).applyMatrix4(this.m).applyMatrix4(this.base); n.set(nx, ny, nz).transformDirection(this.m).transformDirection(this.base);
    this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z); this.t.push(u, w); this.c.push(c[0], c[1], c[2]);
    return this.p.length / 3 - 1;
  }

  // fn(i, j) → { p:[x,y,z], n:[..], t:[u,v], c:[r,g,b] }；三角形方向依法線自動翻轉
  grid(nu, nv, fn) {
    const base = this.p.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const q = fn(i, j); this.vert(...q.p, ...q.n, ...q.t, q.c || [1, 1, 1]);
    }
    const P = this.p, N = this.n;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const A = base + j * (nu + 1) + i, B = A + 1, C = A + nu + 1, D = C + 1;
      for (const [x, y, z] of [[A, B, D], [A, D, C]]) {
        a.set(P[y * 3] - P[x * 3], P[y * 3 + 1] - P[x * 3 + 1], P[y * 3 + 2] - P[x * 3 + 2]);
        b.set(P[z * 3] - P[x * 3], P[z * 3 + 1] - P[x * 3 + 1], P[z * 3 + 2] - P[x * 3 + 2]);
        a.cross(b); n.set(N[x * 3], N[x * 3 + 1], N[x * 3 + 2]);
        if (a.dot(n) >= 0) this.i.push(x, y, z); else this.i.push(x, z, y);
      }
    }
  }

  // 以 (x,y,z) 為中心的方塊
  box(x, y, z, w, h, d, c = [1, 1, 1], faces = 'xXyYzZ') {
    const F = {
      X: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], x: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      Y: [[0, 1, 0], [1, 0, 0], [0, 0, -1]], y: [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      Z: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], z: [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    };
    const s = [w / 2, h / 2, d / 2];
    for (const k of faces) {
      const [N, U, W] = F[k];
      this.grid(1, 1, (i, j) => {
        const e = i * 2 - 1, f = j * 2 - 1;
        return { p: [0, 1, 2].map((q) => [x, y, z][q] + s[q] * (N[q] + U[q] * e + W[q] * f)), n: N, t: this.uvs ? [(e * s[U.findIndex(Boolean)] + x + z) * this.uvs, (f * s[W.findIndex(Boolean)] + y) * this.uvs] : [i, j], c };
      });
    }
  }

  cyl(x, y, z, r0, r1, h, c, seg = 10, top = c) {
    this.grid(seg, 3, (i, j) => {
      const q = i / seg * Math.PI * 2, r = r0 + (r1 - r0) * j / 3;
      return { p: [x + Math.cos(q) * r, y + h * j / 3, z + Math.sin(q) * r], n: [Math.cos(q), 0, Math.sin(q)], t: [i / seg, j / 3], c: j === 3 ? top : c };
    });
    this.grid(seg, 1, (i, j) => {
      const q = i / seg * Math.PI * 2, r = r1 * j;
      return { p: [x + Math.cos(q) * r, y + h, z + Math.sin(q) * r], n: [0, 1, 0], t: [0.5, 0.5], c: top };
    });
  }

  mesh(material, lights, ao) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    bake(g, lights, ao);
    const m = new THREE.Mesh(g, material);
    m.matrixAutoUpdate = false;
    return m;
  }
}

// light: { p:Vector3, c:[r,g,b], r:影響半徑, d?:方向, k0?,k1?:光錐內外 cos }
export function bake(g, lights, ao = () => 1) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, count = P.length / 3;
  const out = new Float32Array(count * 3), dir = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    let R = 0, G = 0, B = 0, dx = nx * 1e-3, dy = ny * 1e-3, dz = nz * 1e-3;
    for (const l of lights) {
      const lx = l.p.x - x, ly = l.p.y - y, lz = l.p.z - z, d2 = lx * lx + ly * ly + lz * lz;
      if (d2 > l.r * l.r) continue;
      const d = Math.sqrt(d2) + 1e-4;
      let e = Math.max((nx * lx + ny * ly + nz * lz) / d * 0.85 + 0.15, 0);
      if (!e) continue;
      if (l.d) {
        const q = -(l.d.x * lx + l.d.y * ly + l.d.z * lz) / d;
        const s = Math.min(Math.max((q - l.k1) / (l.k0 - l.k1), 0), 1);
        e *= s * s * (3 - 2 * s);
      }
      const w = 1 - (d2 / (l.r * l.r)) ** 2;
      e *= w * w / (d2 + 0.5);
      R += l.c[0] * e; G += l.c[1] * e; B += l.c[2] * e;
      const k = e * (l.c[0] + l.c[1] + l.c[2]) / d;
      dx += lx * k; dy += ly * k; dz += lz * k;
    }
    const o = ao(x, y, z);
    out[i * 3] = R * o; out[i * 3 + 1] = G * o; out[i * 3 + 2] = B * o;
    dir[i * 3] = dx; dir[i * 3 + 1] = dy; dir[i * 3 + 2] = dz;
  }
  g.setAttribute('bake', new THREE.BufferAttribute(out, 3));
  g.setAttribute('bakeDir', new THREE.BufferAttribute(dir, 3));
}

// 讓標準材質吃進頂點燈光，並用主光方向保留凹凸與高光
// 氛圍：所有材質共用的燈光倍率。uKey 燭火與投射燈、uMoon 窗光、uAmb 環境補光、uSurf 牆面與地面的底色、uFlat 粉刷程度（蓋過石紋）
export const mood = { uKey: { value: new THREE.Color(1, 1, 1) }, uMoon: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0, 0, 0) }, uSurf: { value: new THREE.Color(1, 1, 1) }, uFlat: { value: 0 } };

export function lit(material, spec = 0.3, shine = 28, surface = false) {
  material.vertexColors = true;
  material.onBeforeCompile = (s) => {
    s.uniforms.uSpec = { value: spec }; Object.assign(s.uniforms, mood);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 bake; attribute vec3 bakeDir; varying vec3 vBake; varying vec3 vBakeDir;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBake = bake; vBakeDir = (viewMatrix * vec4(bakeDir, 0.)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSpec,uFlat; uniform vec3 uKey,uMoon,uAmb,uSurf; varying vec3 vBake; varying vec3 vBakeDir;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 bakeL = vBake * mix(uKey, uMoon, smoothstep(-.15, .3, (vBake.b - vBake.r) / (vBake.b + vBake.r + 1e-4)));${surface ? '\n          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.16), uFlat) * uSurf;' : ''}
          totalEmissiveRadiance += diffuseColor.rgb * uAmb * (.62 + .38 * vNormal.y);
          vec3 bl = normalize(vBakeDir + vec3(1e-5));
          float ng = max(dot(normalize(vNormal), bl), .25), nb = max(dot(normal, bl), 0.);
          totalEmissiveRadiance += diffuseColor.rgb * bakeL * mix(1., min(nb / ng, 1.8), .85);
          vec3 bh = normalize(bl + normalize(vViewPosition));
          totalEmissiveRadiance += bakeL * uSpec * pow(max(dot(normal, bh), 0.), ${shine.toFixed(1)}); }`);
  };
  material.customProgramCacheKey = () => 'lit' + shine + surface;
  return material;
}
