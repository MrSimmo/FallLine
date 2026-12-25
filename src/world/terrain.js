// Streams terrain tiles around the camera. Tiles are built in workers; each vertex morphs to
// the next coarser level before its tile switches, so level changes are never visible.
import * as THREE from 'three/webgpu';
import { TILE } from './scatter.js';
import { snowUniforms } from './snow-material.js';

export class Terrain {
  constructor(scene, material, quality) {
    this.scene = scene;
    this.material = material;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.tiles = new Map();
    this.listeners = { add: () => {}, remove: () => {} };
    this.epoch = 0;
    this.shared = new Map();
    this.pool = new Map();
    const count = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    this.workers = Array.from({ length: count }, () => {
      const w = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
      w.busy = 0;
      w.onmessage = (e) => this.receive(w, e.data);
      w.onerror = () => window.__bootFail('Part of the game did not download. Check the connection and reload.');
      return w;
    });
    this.setQuality(quality);
  }

  setQuality(q) {
    this.levels = q.terrainLevels;   // quads per tile side, finest first
    this.ranges = q.terrainRanges;   // distance where each level hands over
    this.ahead = q.viewAhead;
  }

  setCourse(course, sun) {
    this.epoch++;
    for (const t of this.tiles.values()) this.drop(t);
    this.tiles.clear();
    this.course = course;
    for (const w of this.workers) {
      w.busy = 0;
      w.postMessage({ type: 'course', def: course.def, sun, epoch: this.epoch });
    }
  }

  levelFor(d) {
    let l = 0;
    while (l < this.ranges.length && d > this.ranges[l]) l++;
    return Math.min(l, this.levels.length - 1);
  }

  // Returns the fraction of wanted tiles that are present (1 = complete).
  update(fx, fz) {
    snowUniforms.focus.value.set(fx, fz);
    if (!this.course) return 0;
    const wanted = [];
    const seen = new Set();
    const z0 = Math.floor((fz - this.ahead) / TILE), z1 = Math.floor((fz + 150) / TILE);
    for (let iz = z0; iz <= z1; iz++) {
      const zc = (iz + 0.5) * TILE;
      const c = Math.floor(this.course.center(-zc) / TILE);
      const f = Math.floor(fx / TILE);
      const lo = Math.min(c - 4, f - 3), hi = Math.max(c + 4, f + 3);
      for (let ix = lo; ix <= hi; ix++) {
        const dx = Math.max(ix * TILE - fx, 0, fx - (ix + 1) * TILE);
        const dz = Math.max(iz * TILE - fz, 0, fz - (iz + 1) * TILE);
        const d = Math.hypot(dx, dz);
        const key = ix + ',' + iz;
        seen.add(key);
        const have = this.tiles.get(key);
        const want = this.levelFor(d);
        // Fetch the finer level early so it is there before it is needed.
        const fetch = this.levelFor(Math.max(0, d - 34));
        if (have) {
          have.dist = d;
          if (have.level !== want && have.next && have.next.level === want) { this.swap(have); continue; }
          const target = have.level !== want ? want : fetch;
          const ready = target === have.level || (have.next && have.next.level === target);
          if (!ready && !have.pending) wanted.push({ key, ix, iz, d, level: target, have });
        } else {
          wanted.push({ key, ix, iz, d, level: want, have: null });
        }
      }
    }
    for (const [key, t] of this.tiles) if (!seen.has(key)) { this.drop(t); this.tiles.delete(key); }

    let missing = 0;
    for (const w of wanted) if (!w.have || !w.have.mesh) missing++;
    wanted.sort((a, b) => (a.have ? 40 : 0) + a.d - ((b.have ? 40 : 0) + b.d));
    for (const w of wanted) {
      const worker = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
      if (worker.busy >= 3) break;
      let t = w.have;
      if (!t) {
        t = { key: w.key, ix: w.ix, iz: w.iz, level: -1, mesh: null, next: null, pending: false, dist: w.d };
        this.tiles.set(w.key, t);
      }
      if (t.pending) continue;
      t.pending = true;
      worker.busy++;
      worker.postMessage({ type: 'tile', key: w.key, ix: w.ix, iz: w.iz, n: this.levels[w.level], scatter: !t.mesh, epoch: this.epoch });
    }
    let present = 0;
    for (const t of this.tiles.values()) if (t.mesh) present++;
    return seen.size ? present / seen.size : 0;
  }

  receive(w, m) {
    if (m.epoch !== this.epoch) return;
    w.busy = Math.max(0, w.busy - 1);
    const t = this.tiles.get(m.key);
    if (!t) return;
    t.pending = false;
    const level = this.levels.indexOf(m.n);
    const mesh = this.build(t, m, level);
    if (t.next) this.free(t.next.mesh);
    t.next = { mesh, level };
    if (!t.mesh || this.levelFor(t.dist) === level) this.swap(t);
    if (m.scatter) { t.scatter = m.scatter; this.listeners.add(t); }
  }

  swap(t) {
    if (t.mesh) { this.group.remove(t.mesh); this.free(t.mesh); }
    t.mesh = t.next.mesh; t.level = t.next.level; t.next = null;
    this.group.add(t.mesh);
  }

  drop(t) {
    if (t.mesh) { this.group.remove(t.mesh); this.free(t.mesh); }
    if (t.next) this.free(t.next.mesh);
    if (t.scatter) this.listeners.remove(t);
  }

  // Meshes are pooled, not disposed: tiles share index and position buffers, and disposing
  // one geometry would destroy those buffers for all the others.
  free(mesh) { this.pool.get(mesh.userData.n).push(mesh); }

  grid(n) {
    let g = this.shared.get(n);
    if (g) return g;
    const N = n + 1, step = TILE / n;
    const pos = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = (j * N + i) * 3; pos[k] = i * step; pos[k + 2] = j * step; }
    const idx = N * N > 65535 ? new Uint32Array(n * n * 6) : new Uint16Array(n * n * 6);
    let k = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
        // Split along a–d everywhere: the worker's coarse heights assume this diagonal.
        idx[k++] = a; idx[k++] = c; idx[k++] = d;
        idx[k++] = a; idx[k++] = d; idx[k++] = b;
      }
    }
    g = { position: new THREE.BufferAttribute(pos, 3), index: new THREE.BufferAttribute(idx, 1) };
    this.shared.set(n, g);
    return g;
  }

  build(t, m, level) {
    let pool = this.pool.get(m.n);
    if (!pool) this.pool.set(m.n, (pool = []));
    let mesh = pool.pop();
    if (mesh) {
      for (const [name, data] of [['aH', m.hd], ['aN', m.nrm], ['aM', m.mask]]) {
        const a = mesh.geometry.getAttribute(name);
        a.array.set(data);
        a.needsUpdate = true;
      }
    } else {
      const g = new THREE.BufferGeometry();
      const s = this.grid(m.n);
      g.setAttribute('position', s.position);
      g.setIndex(s.index);
      g.setAttribute('aH', new THREE.BufferAttribute(m.hd, 3));
      g.setAttribute('aN', new THREE.BufferAttribute(m.nrm, 4, true));
      g.setAttribute('aM', new THREE.BufferAttribute(m.mask, 4, true));
      g.boundingSphere = new THREE.Sphere();
      mesh = new THREE.Mesh(g, this.material);
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      mesh.userData.n = m.n;
      mesh.userData.morph = new THREE.Vector2();
    }
    mesh.geometry.boundingSphere.center.set(TILE / 2, (m.min + m.max) / 2, TILE / 2);
    mesh.geometry.boundingSphere.radius = Math.hypot(TILE * 0.71, (m.max - m.min) / 2 + 2);
    mesh.position.set(t.ix * TILE, 0, t.iz * TILE);
    mesh.updateMatrix();
    mesh.updateMatrixWorld(true);
    const end = this.ranges[level] ?? 1e6;
    const start = level === 0 ? end * 0.6 : this.ranges[level - 1] + (end - this.ranges[level - 1]) * 0.6;
    mesh.userData.morph.set(start, end - 1);
    return mesh;
  }
}
