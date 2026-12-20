/* 整机三维查看器：手写 WebGL2，无依赖。
 * 模型 = web_model.py 导出的 .dzm（gzip → 'DZM1' + JSON 头 + 顶点/索引/AO 贴图）。
 * 机器坐标 mm：X 右、Y 后、Z 上。零件按组（静止 / Y / X / Z / B / 墨水 / A / C / 墨水 / 右路静止）给矩阵，六个轴就能动。
 */
const AXIS_COLOR = { X: [0.94, 0.71, 0.24], Y: [0.94, 0.71, 0.24], Z: [0.91, 0.36, 0.38], B: [0.91, 0.36, 0.38], A: [0.30, 0.72, 0.78], C: [0.30, 0.72, 0.78] };
const AXIS_GROUPS = { X: ['X'], Y: ['Y', 'X'], Z: ['Z', 'B', 'inkL'], B: ['B', 'inkL'], A: ['A', 'C', 'inkR'], C: ['C', 'inkR'] };
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let modelPromise = null;

// ------------------------------------------------------------------ 小矩阵库（列主序）
const M4 = {
  id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  zero: () => new Float32Array(16),
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
    }
    return o;
  },
  t(x, y, z) { const m = M4.id(); m[12] = x; m[13] = y; m[14] = z; return m; },
  persp(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m;
  },
  look(e, c, u) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2]; let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
  },
  apply(m, p) {
    const x = p[0], y = p[1], z = p[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w, w];
  },
};

// ------------------------------------------------------------------ 着色器
const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aNrm;
layout(location=2) in vec2 aSkin;
layout(location=3) in vec2 aWA;
uniform mat4 uG[10];
uniform float uS;
uniform vec3 uOff;
uniform mat4 uVP;
out vec3 vPos; out vec3 vN; out float vAO; flat out int vG;
void main() {
  vec4 p = vec4(aPos * uS + uOff, 1.0);
  int ga = int(aSkin.x + 0.5), gb = int(aSkin.y + 0.5);
  mat4 A = uG[ga], B = uG[gb];
  vec4 wp = mix(A * p, B * p, aWA.x);
  vec3 n = mix(mat3(A) * aNrm.xyz, mat3(B) * aNrm.xyz, aWA.x);
  vPos = wp.xyz; vN = n; vAO = aWA.y; vG = ga;
  gl_Position = uVP * wp;
}`;
const FS = `#version 300 es
precision highp float;
in vec3 vPos; in vec3 vN; in float vAO; flat in int vG;
uniform vec3 uEye, uBase;
uniform float uMetal, uRough, uOpacity;
uniform int uPlanar;
uniform sampler2D uAOTex;
uniform vec4 uAORect;
uniform vec4 uHi[10];
uniform float uTime;
out vec4 o;
const float PI = 3.14159265;
vec3 env(vec3 r) {
  float t = r.z * 0.5 + 0.5;
  vec3 c = mix(vec3(0.26, 0.28, 0.31), vec3(0.92, 0.96, 1.0), smoothstep(0.30, 0.92, t));
  c += vec3(3.0, 2.95, 2.85) * smoothstep(0.93, 0.99, dot(r, normalize(vec3(-0.45, -0.7, 0.65))));
  c += vec3(1.6, 1.75, 1.9) * smoothstep(0.90, 0.985, dot(r, normalize(vec3(0.75, -0.35, 0.45))));
  c += vec3(0.9, 0.95, 1.05) * smoothstep(0.55, 1.0, r.z) * 0.8;
  c += vec3(0.35, 0.42, 0.5) * smoothstep(0.85, 0.98, dot(r, normalize(vec3(0.0, 0.95, 0.3))));
  return c;
}
float D_ggx(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float G_sch(float nv, float nl, float r) { float k = (r + 1.0) * (r + 1.0) / 8.0; return nv / (nv * (1.0 - k) + k) * nl / (nl * (1.0 - k) + k); }
vec3 light(vec3 N, vec3 V, vec3 L, vec3 C, vec3 diff, vec3 F0, float r) {
  float nl = max(dot(N, L), 0.0); if (nl <= 0.0) return vec3(0.0);
  vec3 H = normalize(L + V); float nh = max(dot(N, H), 0.0), nv = max(dot(N, V), 1e-3), vh = max(dot(V, H), 0.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - vh, 5.0);
  vec3 spec = D_ggx(nh, r * r) * G_sch(nv, nl, r) * F / (4.0 * nv * nl + 1e-4);
  return ((1.0 - F) * diff / PI + spec) * C * nl;
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uEye - vPos);
  float ao = vAO;
  if (uPlanar == 1) ao = texture(uAOTex, (vPos.xz - uAORect.xy) / uAORect.zw).r;
  if (uPlanar == 2) ao = texture(uAOTex, (vPos.xy - uAORect.xy) / uAORect.zw).r;
  ao = mix(0.18, 1.0, ao);
  float r = clamp(uRough, 0.07, 1.0);
  vec3 F0 = mix(vec3(0.04), uBase, uMetal);
  vec3 diff = uBase * (1.0 - uMetal);
  vec3 col = vec3(0.0);
  float sh = mix(0.35, 1.0, ao);
  col += light(N, V, normalize(vec3(-0.45, -0.75, 0.9)), vec3(3.4, 3.3, 3.1), diff, F0, r) * sh;
  col += light(N, V, normalize(vec3(0.85, -0.3, 0.35)), vec3(1.2, 1.35, 1.55), diff, F0, r) * sh;
  col += light(N, V, normalize(vec3(0.1, 0.95, 0.45)), vec3(1.0, 1.2, 1.45), diff, F0, r) * sh;
  float nv = max(dot(N, V), 1e-3);
  vec3 Fr = F0 + (max(vec3(1.0 - r), F0) - F0) * pow(1.0 - nv, 5.0);
  vec3 irr = mix(vec3(0.30, 0.32, 0.36), vec3(0.80, 0.85, 0.92), N.z * 0.5 + 0.5);
  vec3 R = reflect(-V, N);
  vec3 spec = mix(env(R), irr * 1.1, r * r * 0.9);
  col += diff * irr * ao * (1.0 - Fr) + spec * Fr * ao;
  vec4 hi = uHi[vG];
  if (hi.a > 0.0) {
    float pulse = 0.55 + 0.45 * sin(uTime * 5.0);
    float rim = pow(1.0 - nv, 2.0);
    col = mix(col, col * 0.6 + hi.rgb * 0.55, hi.a * 0.55) + hi.rgb * hi.a * (0.25 * pulse + 0.9 * rim);
  }
  col = aces(col * 0.82);
  col = pow(col, vec3(1.0 / 2.2));
  float a = uOpacity;
  if (a < 1.0) a = clamp(a + pow(1.0 - nv, 3.0) * 0.55, 0.0, 1.0);
  o = vec4(col * a, a);
}`;
const GVS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aXY;
uniform mat4 uVP; uniform vec4 uRect;
out vec2 vUV;
void main() { vec2 p = uRect.xy + aXY * uRect.zw; vUV = aXY; gl_Position = uVP * vec4(p, 0.0, 1.0); }`;
const GFS = `#version 300 es
precision highp float;
in vec2 vUV; uniform sampler2D uTex; uniform float uAlpha;
out vec4 o;
void main() {
  float ao = texture(uTex, vUV).r;
  float edge = smoothstep(0.0, 0.18, vUV.x) * smoothstep(1.0, 0.82, vUV.x) * smoothstep(0.0, 0.18, vUV.y) * smoothstep(1.0, 0.82, vUV.y);
  float a = pow(clamp(1.0 - ao, 0.0, 1.0), 0.8) * uAlpha * edge;
  o = vec4(vec3(0.01, 0.02, 0.03) * a, a);
}`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

async function loadModel(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  let buf = await res.arrayBuffer();
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (!('DecompressionStream' in window)) throw new Error('no DecompressionStream');
    const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    buf = await new Response(ds).arrayBuffer();
  }
  const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
  if (magic !== 'DZM1') throw new Error('bad model');
  const hlen = new DataView(buf).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen)));
  return { header, base: 8 + hlen, buf };
}

class Viewer {
  constructor(root) {
    this.root = root;
    this.canvas = root.querySelector('.viewer-canvas');
    this.label = root.querySelector('.viewer-label');
    this.desc = root.querySelector('.axis-desc');
    this.state = { X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 };
    this.axis = null; this.axisT = 0; this.demo = false; this.demoT = 0; this.dual = true;
    this.cam = { az: 0.62, el: 0.30, dist: 1, tx: 0, ty: -95, tz: 160 };
    this.vel = { az: 0, el: 0 }; this.idle = 0; this.dirty = true; this.visible = true; this.time = 0;
  }

  async init() {
    const gl = this.canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    modelPromise = modelPromise || loadModel(this.root.dataset.model);
    const { header: H, base, buf } = await modelPromise;
    this.H = H;
    this.prog = compile(gl, VS, FS);
    this.gprog = compile(gl, GVS, GFS);
    const B = H.buffers;
    const slice = (b, T, n) => new T(buf, base + b.offset, n || b.length / T.BYTES_PER_ELEMENT);
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    const vb = (data, loc, size, type, norm, stride, off) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type, norm, stride, off); return b;
    };
    vb(slice(B.position, Int16Array), 0, 3, gl.SHORT, false, 6, 0);
    vb(slice(B.normal, Int8Array), 1, 4, gl.BYTE, true, 4, 0);
    const aux = slice(B.aux, Uint8Array);
    const ab = vb(aux, 2, 2, gl.UNSIGNED_BYTE, false, 4, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ab); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, true, 4, 2);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, slice(B.index, Uint32Array), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.tex = {};
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const [name, t] of Object.entries(H.textures)) {
      const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, t.w, t.h, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(buf, base + t.offset, t.length));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.tex[name] = { tx, rect: t.rect };
    }
    this.gvao = gl.createVertexArray(); gl.bindVertexArray(this.gvao);
    const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    const [lo, hi] = H.bbox;
    this.center = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2 - 8, (lo[2] + hi[2]) / 2 - 14];
    this.radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    this.home();
    this.bind();
    this.resize();
    new ResizeObserver(() => { this.resize(); this.dirty = true; }).observe(this.canvas);
    new IntersectionObserver(es => { this.visible = es[0].isIntersecting; if (this.visible) this.kick(); }).observe(this.root);
    this.root.classList.add('ready');
    this.kick();
  }

  home() {
    Object.assign(this.cam, { az: 0.62, el: 0.27, tx: this.center[0], ty: this.center[1], tz: this.center[2] });
    this.cam.dist = this.radius / Math.sin(0.5 * 0.52) * 0.9;
    this.dirty = true;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(r.width * dpr)); this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.w = r.width; this.h = r.height;
    const asp = r.width / Math.max(r.height, 1);
    this.fovY = asp < 1 ? 0.62 : 0.52;
  }

  // ------------------------------------------------------------ 交互
  bind() {
    const c = this.canvas, pts = new Map();
    let mode = null, lastPinch = 0, engagedUntil = 0;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      mode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      if (pts.size === 2) { const [a, b] = [...pts.values()]; lastPinch = Math.hypot(a[0] - b[0], a[1] - b[1]); mode = 'pinch'; }
      this.idle = 0; this.vel.az = this.vel.el = 0; engagedUntil = performance.now() + 15000; this.root.classList.add('used'); this.kick();
    });
    c.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId), dx = e.clientX - p[0], dy = e.clientY - p[1];
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (mode === 'pinch' && pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (lastPinch) this.zoom(lastPinch / d); lastPinch = d;
      } else if (mode === 'pan') this.pan(dx, dy);
      else if (mode === 'orbit') { this.vel.az = -dx * 0.006; this.vel.el = dy * 0.005; this.cam.az += this.vel.az; this.cam.el += this.vel.el; this.clampCam(); }
      this.idle = 0; this.dirty = true; this.kick();
    });
    const up = e => { pts.delete(e.pointerId); if (pts.size < 2) lastPinch = 0; if (!pts.size) mode = null; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', e => {
      if (!e.ctrlKey && performance.now() > engagedUntil) return;     // 没点过模型时滚轮照常滚页面
      e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); this.idle = 0; this.kick();
    }, { passive: false });
    c.addEventListener('dblclick', () => { this.home(); this.kick(); });
    this.root.querySelectorAll('.axis-btn').forEach(b => b.addEventListener('click', () => this.setAxis(b.dataset.axis === this.axis ? null : b.dataset.axis)));
    const demoBtn = this.root.querySelector('[data-act="demo"]');
    demoBtn && demoBtn.addEventListener('click', () => this.setDemo(!this.demo));
    const resetBtn = this.root.querySelector('[data-act="reset"]');
    resetBtn && resetBtn.addEventListener('click', () => { this.setAxis(null); this.setDemo(false); this.home(); this.kick(); });
    this.root.querySelectorAll('[data-config]').forEach(b => b.addEventListener('click', () => {
      this.dual = b.dataset.config === 'dual';
      this.root.querySelectorAll('[data-config]').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      this.root.querySelectorAll('.axis-a, .axis-c').forEach(x => { x.disabled = !this.dual; });
      if (!this.dual && (this.axis === 'A' || this.axis === 'C')) this.setAxis(null);
      this.dirty = true; this.kick();
    }));
  }

  clampCam() { this.cam.el = Math.max(-0.05, Math.min(1.35, this.cam.el)); }
  zoom(k) { this.cam.dist = Math.max(this.radius * 1.1, Math.min(this.radius * 7, this.cam.dist * k)); this.dirty = true; }
  pan(dx, dy) {
    const s = this.cam.dist * Math.tan(this.fovY / 2) * 2 / this.h, az = this.cam.az, el = this.cam.el;
    const right = [Math.cos(az), Math.sin(az), 0], upv = [-Math.sin(el) * Math.sin(az), Math.sin(el) * Math.cos(az), Math.cos(el)];
    this.cam.tx += (-dx * right[0] + dy * upv[0]) * s; this.cam.ty += (-dx * right[1] + dy * upv[1]) * s; this.cam.tz += (-dx * right[2] + dy * upv[2]) * s;
    this.dirty = true;
  }

  setAxis(ax) {
    this.axis = ax; this.axisT = 0;
    if (ax) this.setDemo(false, true);
    this.root.querySelectorAll('.axis-btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.axis === ax ? 'true' : 'false'));
    const b = ax && this.root.querySelector('.axis-btn[data-axis="' + ax + '"]');
    if (this.desc) this.desc.textContent = b ? b.dataset.desc : this.desc.dataset.default;
    this.kick();
  }

  setDemo(on, quiet) {
    this.demo = on; this.demoT = 0;
    const btn = this.root.querySelector('[data-act="demo"]');
    btn && btn.classList.toggle('playing', on);
    if (on) { this.axis = null; this.root.querySelectorAll('.axis-btn').forEach(b => b.setAttribute('aria-pressed', 'false')); }
    if (this.desc && !this.axis) this.desc.textContent = this.desc.dataset.default;
    if (!quiet) this.kick();
  }

  // ------------------------------------------------------------ 动画
  targets(dt) {
    const s = this.state, goal = { X: 0, Y: 0, Z: 0, A: 0, B: 0, C: 0 };
    const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
    if (this.axis) {
      this.axisT += dt;
      const t = this.axisT, w = 0.5 - 0.5 * Math.cos(t * 1.6);
      goal[this.axis] = { X: 24 * Math.sin(t * 0.8), Y: 22 * Math.sin(t * 0.8), Z: 34 * w, A: 34 * w, B: -14 * w, C: -14 * w }[this.axis];
    } else if (this.demo) {
      this.demoT += dt;
      const T = 15, t = this.demoT % T;
      const sq = (u, r) => {                                // 方形路径，u ∈ [0,1)
        const k = (u * 4) % 4, i = Math.floor(k), f = k - i;
        const P = [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
        return [P[i][0] + (P[i + 1][0] - P[i][0]) * f, P[i][1] + (P[i + 1][1] - P[i][1]) * f];
      };
      const dual = this.dual;
      if (t < 6) { const u = t / 6; [goal.X, goal.Y] = sq(u * 2 % 1, 12); goal.B = -6 * u; goal.Z = Math.floor(u * 2) * 0.8; }
      else if (t < 7.5 || !dual) { const u = ease((t - 6) / 1.5); goal.B = -6 + 0.6 * u; goal.Z = 0.8 + 18 * u; goal.A = dual ? -9 * u : 0; if (!dual && t >= 7.5) { goal.Z = 18.8 * (1 - ease((t - 7.5) / 2)); goal.B = -5.4; } }
      if (dual && t >= 7.5 && t < 13) { const u = (t - 7.5) / 5.5; const p = sq(u * 2 % 1, 10); goal.X = p[0] - 30.5; goal.Y = p[1]; goal.C = -6 * u; goal.Z = 18.8; goal.A = -9 + Math.floor(u * 2) * 0.8; goal.B = -5.4; }
      if (dual && t >= 13) { const u = ease((t - 13) / 2); goal.Z = 18.8 * (1 - u); goal.A = -8.2 * (1 - u); goal.X = -30.5 * (1 - u); goal.C = -6 * (1 - u); goal.B = -5.4 * (1 - u); }
      if (!dual && t >= 9.5) { const u = ease((t - 9.5) / 2); goal.B = -5.4 * (1 - u); goal.Z = 0; }
    }
    if (this.demo) this.demoCaption(this.demoT % 15);
    const k = 1 - Math.exp(-dt * (this.demo ? 14 : 6));
    let moving = false;
    for (const a in s) { const d = goal[a] - s[a]; if (Math.abs(d) > 0.01) moving = true; s[a] += d * k; }
    return moving || !!this.axis || this.demo;
  }

  demoCaption(t) {
    const btn = this.root.querySelector('[data-act="demo"]');
    if (!btn || !this.desc) return;
    const list = (this.dual ? btn.dataset.phases : btn.dataset.phasesSingle || '').split('|');
    const i = this.dual ? (t < 6 ? 0 : t < 7.5 ? 1 : t < 13 ? 2 : 3) : (t < 6 ? 0 : t < 9.5 ? 1 : 2);
    if (list[i] && this.desc.textContent !== list[i]) this.desc.textContent = list[i];
  }

  groups() {
    const s = this.state, H = this.H, G = {};
    G.static = M4.id(); G.staticR = M4.id();
    G.Y = M4.t(0, s.Y, 0); G.X = M4.t(s.X, s.Y, 0);
    const ink = (key, z, b) => {
      const [lo, hi] = H.inks[key], z0 = lo[2], len = hi[2] - lo[2], k = Math.max(0.05, (len + b) / len);
      const m = M4.id(); m[10] = k; m[14] = z0 * (1 - k) + z; return m;
    };
    G.Z = M4.t(0, 0, s.Z); G.B = M4.t(0, 0, s.Z + s.B); G.inkL = ink('inkL', s.Z, s.B);
    G.A = M4.t(0, 0, s.A); G.C = M4.t(0, 0, s.A + s.C); G.inkR = ink('inkR', s.A, s.C);
    if (!this.dual) for (const k of ['A', 'C', 'inkR', 'staticR']) G[k] = M4.zero();
    return G;
  }

  kick() {
    if (this.raf || !this.visible) return;
    this.last = performance.now();
    const loop = now => {
      this.raf = 0;
      const dt = Math.min((now - this.last) / 1000, 0.05); this.last = now; this.time += dt;
      let active = this.targets(dt);
      this.idle += dt;
      if (Math.abs(this.vel.az) + Math.abs(this.vel.el) > 1e-4 && this.idle > 0.05) {
        this.cam.az += this.vel.az; this.cam.el += this.vel.el; this.vel.az *= 0.92; this.vel.el *= 0.92; this.clampCam(); active = true;
      }
      if (!reduced && this.idle > 5 && !this.axis) { this.cam.az += dt * 0.12; active = true; }
      this.draw();
      if ((active || this.dirty) && this.visible) this.raf = requestAnimationFrame(loop);
      this.dirty = false;
    };
    this.raf = requestAnimationFrame(loop);
  }

  draw() {
    const gl = this.gl, H = this.H, c = this.cam;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const eye = [c.tx + c.dist * Math.cos(c.el) * Math.sin(c.az), c.ty - c.dist * Math.cos(c.el) * Math.cos(c.az), c.tz + c.dist * Math.sin(c.el)];
    const view = M4.look(eye, [c.tx, c.ty, c.tz], [0, 0, 1]);
    const proj = M4.persp(this.fovY, this.w / Math.max(this.h, 1), 20, 6000);
    const vp = M4.mul(proj, view);
    this.vp = vp;
    const G = this.groups();
    // 桌面阴影
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (this.tex.ground) {
      const g = this.gprog; gl.useProgram(g.p);
      gl.uniformMatrix4fv(g.u.uVP, false, vp); gl.uniform4fv(g.u.uRect, this.tex.ground.rect);
      gl.uniform1f(g.u.uAlpha, 0.9);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex.ground.tx); gl.uniform1i(g.u.uTex, 0);
      gl.depthMask(false); gl.bindVertexArray(this.gvao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.depthMask(true);
    }
    const P = this.prog; gl.useProgram(P.p);
    gl.bindVertexArray(this.vao);
    gl.uniformMatrix4fv(P.u.uVP, false, vp);
    gl.uniform1f(P.u.uS, H.scale); gl.uniform3fv(P.u.uOff, H.offset); gl.uniform3fv(P.u.uEye, eye);
    gl.uniform1f(P.u.uTime, this.time);
    const mats = new Float32Array(16 * 10);
    H.groups.forEach((n, i) => mats.set(G[n], i * 16));
    gl.uniformMatrix4fv(P.u.uG, false, mats);
    const hi = new Float32Array(40);
    const active = this.axis || null;
    if (active) for (const n of AXIS_GROUPS[active]) { const i = H.groups.indexOf(n); hi.set([...AXIS_COLOR[active], 1], i * 4); }
    gl.uniform4fv(P.u.uHi, hi);
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(P.u.uAOTex, 0);
    const drawOne = d => {
      const m = H.materials[d.mat];
      gl.uniform3fv(P.u.uBase, m.base); gl.uniform1f(P.u.uMetal, m.metal); gl.uniform1f(P.u.uRough, m.rough); gl.uniform1f(P.u.uOpacity, m.opacity);
      const planar = d.mat === 'alu_back' ? 'back' : d.mat === 'alu_bottom' ? 'bottom' : null;
      gl.uniform1i(P.u.uPlanar, planar ? (planar === 'back' ? 1 : 2) : 0);
      if (planar) { gl.bindTexture(gl.TEXTURE_2D, this.tex[planar].tx); gl.uniform4fv(P.u.uAORect, this.tex[planar].rect); }
      gl.drawElements(gl.TRIANGLES, d.count, gl.UNSIGNED_INT, d.start * 4);
    };
    gl.disable(gl.CULL_FACE);
    for (const d of H.draws) if (!d.transparent) drawOne(d);
    gl.depthMask(false); gl.enable(gl.CULL_FACE);
    for (const face of [gl.FRONT, gl.BACK]) { gl.cullFace(face); for (const d of H.draws) if (d.transparent) drawOne(d); }
    gl.depthMask(true); gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(null);
    this.place(G);
  }

  place(G) {
    if (!this.label) return;
    const ax = this.axis;
    if (!ax) { this.label.hidden = true; return; }
    const grp = { X: 'X', Y: 'Y', Z: 'Z', A: 'A', B: 'B', C: 'C' }[ax];
    const p = M4.apply(G[grp], this.H.anchors[ax]);
    const q = M4.apply(this.vp, p);
    if (q[3] <= 0) { this.label.hidden = true; return; }
    const x = (q[0] * 0.5 + 0.5) * this.w, y = (0.5 - q[1] * 0.5) * this.h;
    const btn = this.root.querySelector('.axis-btn[data-axis="' + ax + '"] span');
    this.label.innerHTML = '<b>' + ax + '</b>' + (btn ? btn.textContent : '');
    this.label.style.setProperty('--c', 'rgb(' + AXIS_COLOR[ax].map(v => Math.round(v * 255)).join(',') + ')');
    this.label.style.left = x + 'px'; this.label.style.top = y + 'px';
    this.label.hidden = false;
  }
}

function start(root) {
  if (!root.dataset.model) { root.classList.add('no-gl'); return; }
  const v = new Viewer(root);
  v.init().catch(err => { console.warn('viewer:', err); root.classList.add('no-gl'); });
}

const roots = document.querySelectorAll('.viewer');
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); start(e.target); } }), { rootMargin: '300px' });
  roots.forEach(r => io.observe(r));
} else roots.forEach(start);
