// Micro Slats background — vanilla WebGL2 port of React Bits "MicroSlats" (MIT, reactbits.dev).
// The original's `ogl` fluid simulation is replaced by a light pointer glow, so there are no
// dependencies and it runs under the strict Content-Security-Policy.

const PASS_VERTEX = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }`;

const FIELD_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec4 uGrid;
uniform vec2 uOrigin;
uniform vec2 uSlat;
uniform float uTime;
uniform float uScale;
uniform float uDirection;
uniform float uChop;
uniform float uStretch;
uniform float uGlint;
uniform float uContrast;
uniform float uPerspective;
uniform float uFog;
uniform float uIntro;
uniform vec3 uPointer;
out vec4 fragColor;

const float TURN[4] = float[4](0.0, -0.95, 0.78, 1.62);
const float LENGTH[4] = float[4](2.6, 1.7, 1.12, 0.76);
const float HEIGHT[4] = float[4](1.0, 0.75, 0.5, 0.3);
const float SHIFT[4] = float[4](0.0, 2.3, 4.1, 1.1);

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  float row = uGrid.y - 1.0 - cell.y;
  vec2 center = uOrigin + vec2(cell.x, row) * uGrid.zw + uSlat * 0.5;
  float v = clamp(center.y / uSize.y, 0.0, 1.0);

  vec2 dp = (center - uPointer.xy) / 150.0;
  float ink = uPointer.z * exp(-dot(dp, dp));

  float horizon = mix(8.0, 0.5, uPerspective);
  float depth = (1.0 + horizon) / (v + horizon);
  vec2 world = vec2((center.x - uSize.x * 0.5) / uSize.y * depth, (depth - 1.0) * horizon * 2.2);
  world /= max(uScale, 0.05);

  float meander = 0.55 * sin(dot(world, vec2(0.23, 0.41)) * 0.9 + uTime * 0.13)
    + 0.3 * sin(dot(world, vec2(-0.37, 0.19)) * 1.4 - uTime * 0.09);
  float steep = uChop * 0.45;
  float height = 0.0;
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    float angle = uDirection + TURN[i];
    vec2 heading = vec2(cos(angle), sin(angle));
    float k = 6.2831853 / LENGTH[i];
    float omega = sqrt(9.81 * k) * 0.35;
    float theta = k * dot(world, heading) - omega * uTime + SHIFT[i] + meander * (0.6 + 0.3 * float(i));
    height += HEIGHT[i] * (cos(theta) + steep * cos(2.0 * theta));
    total += HEIGHT[i] * (1.0 + steep);
  }
  float level = clamp(0.5 + 0.5 * height / (total * 0.85), 0.0, 1.0);
  float crest = smoothstep(0.6, 1.0, level);
  float glint = crest * crest * uGlint;

  float haze = mix(1.0, 1.0 - uFog, pow(1.0 - v, 1.4));
  float light = (pow(level, uContrast) + glint * 0.8) * haze;
  float glow = 1.0 - exp(-max(ink, 0.0) * 1.6);
  light = 1.0 - (1.0 - clamp(light, 0.0, 1.0)) * (1.0 - glow);

  float front = uIntro * 1.35;
  float reveal = 1.0 - smoothstep(front - 0.35, front, v);
  float sweep = exp(-pow((v - front + 0.22) / 0.07, 2.0)) * (1.0 - uIntro);
  light = (light + sweep * 0.8) * reveal;
  light = max(light, 0.045 * reveal);
  float span = mix(1.0 - uStretch, 1.0, level) + glow * 0.3;
  span = clamp(span, 0.08, 1.0) * mix(0.1, 1.0, reveal);
  float tint = clamp(max(glint * 1.4, glow * 0.9) + sweep, 0.0, 1.0);
  fragColor = vec4(clamp(light, 0.0, 1.0), span, tint, 0.5);
}`;

const SLAT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D tField;
uniform vec2 uSize;
uniform float uDpr;
uniform vec4 uGrid;
uniform vec2 uOrigin;
uniform vec2 uSlat;
uniform float uRound;
uniform vec3 uColor;
uniform vec3 uGlintColor;
uniform vec4 uBackground;
out vec4 fragColor;

float pill(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 local = p - uOrigin;
  vec2 cell = floor(local / uGrid.zw);
  vec4 background = vec4(uBackground.rgb * uBackground.a, uBackground.a);
  vec4 slat = vec4(0.0);
  if (cell.x >= 0.0 && cell.y >= 0.0 && cell.x < uGrid.x && cell.y < uGrid.y) {
    vec4 field = texelFetch(tField, ivec2(int(cell.x), int(uGrid.y - 1.0 - cell.y)), 0);
    vec2 offset = local - cell * uGrid.zw - uSlat * 0.5;
    vec2 halfSize = vec2(uSlat.x * 0.5, uSlat.y * 0.5 * field.g);
    float radius = uRound * min(halfSize.x, halfSize.y);
    float alpha = clamp(0.5 - pill(offset, halfSize, radius) * uDpr, 0.0, 1.0) * field.r;
    slat = vec4(mix(uColor, uGlintColor, field.b) * alpha, alpha);
  }
  fragColor = slat + background * (1.0 - slat.a);
}`;

const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const PIXEL_BUDGET = 4.5e6;

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function makeProgram(gl, fragment) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
  const vs = sh(gl.VERTEX_SHADER, PASS_VERTEX), fs = sh(gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs);
  gl.bindAttribLocation(p, 0, 'position');
  gl.linkProgram(p);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

/** Mount the slats background into `container`. Returns { setColors, destroy } or null without WebGL2. */
export function mountMicroSlats(container, opts = {}) {
  const o = {
    color: '#3B507D', glintColor: '#E7E2CE', background: '#0C1838',
    slatWidth: 10, slatHeight: 25, gap: 3, roundness: 0.75,
    scale: 1.5, speed: 0.6, direction: 250, chop: 0.55, stretch: 0, glint: 0.7,
    contrast: 1.25, perspective: 0.55, fog: 0.55, introDuration: 1.5, ...opts,
  };
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const field = makeProgram(gl, FIELD_FRAGMENT);
  const slats = makeProgram(gl, SLAT_FRAGMENT);
  if (!field || !slats) return null;

  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  let texW = 0, texH = 0;
  const ensureTarget = (w, h) => {
    if (w === texW && h === texH) return;
    texW = w; texH = h;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  container.prepend(canvas);

  let colors = { color: hexToRgb(o.color), glint: hexToRgb(o.glintColor), bg: hexToRgb(o.background) };
  const reduce = document.documentElement.dataset.motion === 'reduce';
  let width = 1, height = 1, dpr = 1, time = 0, intro = reduce ? 1 : 0, raf = 0, last = 0, visible = true;
  const pointer = { x: -9999, y: -9999, ink: 0 };

  const draw = () => {
    const slatW = o.slatWidth, slatH = o.slatHeight, gap = o.gap;
    const pitchX = slatW + gap, pitchY = slatH + gap;
    const cols = Math.min(2048, Math.ceil((width + gap) / pitchX) + 1);
    const rows = Math.min(2048, Math.ceil((height + gap) / pitchY) + 1);
    const originX = (width - (cols * pitchX - gap)) / 2;
    const originY = (height - (rows * pitchY - gap)) / 2;
    ensureTarget(cols, rows);
    const ie = intro < 0.5 ? 4 * intro ** 3 : 1 - Math.pow(-2 * intro + 2, 3) / 2;

    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, cols, rows);
    gl.useProgram(field.p);
    const f = field.u;
    gl.uniform2f(f.uSize, width, height);
    gl.uniform4f(f.uGrid, cols, rows, pitchX, pitchY);
    gl.uniform2f(f.uOrigin, originX, originY);
    gl.uniform2f(f.uSlat, slatW, slatH);
    gl.uniform1f(f.uTime, time);
    gl.uniform1f(f.uScale, o.scale);
    gl.uniform1f(f.uDirection, (o.direction * Math.PI) / 180);
    gl.uniform1f(f.uChop, o.chop);
    gl.uniform1f(f.uStretch, o.stretch);
    gl.uniform1f(f.uGlint, o.glint);
    gl.uniform1f(f.uContrast, o.contrast);
    gl.uniform1f(f.uPerspective, o.perspective);
    gl.uniform1f(f.uFog, o.fog);
    gl.uniform1f(f.uIntro, ie);
    gl.uniform3f(f.uPointer, pointer.x, pointer.y, pointer.ink);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(slats.p);
    const s = slats.u;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(s.tField, 0);
    gl.uniform2f(s.uSize, width, height);
    gl.uniform1f(s.uDpr, dpr);
    gl.uniform4f(s.uGrid, cols, rows, pitchX, pitchY);
    gl.uniform2f(s.uOrigin, originX, originY);
    gl.uniform2f(s.uSlat, slatW, slatH);
    gl.uniform1f(s.uRound, o.roundness);
    gl.uniform3fv(s.uColor, colors.color);
    gl.uniform3fv(s.uGlintColor, colors.glint);
    gl.uniform4f(s.uBackground, ...colors.bg, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = now => {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    if (!reduce) time += dt * o.speed;
    if (intro < 1) intro = Math.min(1, intro + dt / o.introDuration);
    pointer.ink *= Math.exp(-dt * 1.2);
    draw();
    if (!reduce || intro < 1 || pointer.ink > 0.01) raf = requestAnimationFrame(frame);
    else last = 0;
  };
  const wake = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); };
  const resize = () => {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(PIXEL_BUDGET / (width * height)));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw(); wake();
  };
  const onMove = e => {
    if (reduce) return;
    const r = container.getBoundingClientRect();
    const nx = e.clientX - r.left, ny = e.clientY - r.top;
    const moved = Math.hypot(nx - pointer.x, ny - pointer.y);
    pointer.x = nx; pointer.y = ny;
    pointer.ink = Math.min(0.9, pointer.ink + Math.min(moved, 40) / 160);
    wake();
  };
  const onVis = () => { last = 0; wake(); };

  const ro = new ResizeObserver(resize); ro.observe(container);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) { last = 0; wake(); } });
  io.observe(container);
  addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('visibilitychange', onVis);
  resize();

  return {
    setColors(c) { colors = { color: hexToRgb(c.color), glint: hexToRgb(c.glintColor), bg: hexToRgb(c.background) }; draw(); },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      removeEventListener('pointermove', onMove); document.removeEventListener('visibilitychange', onVis);
      gl.deleteProgram(field.p); gl.deleteProgram(slats.p); gl.deleteTexture(tex); gl.deleteFramebuffer(fbo);
      gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); canvas.remove();
    },
  };
}
