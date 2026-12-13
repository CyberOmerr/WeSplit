// Light Tunnel background — vanilla WebGL2 port of React Bits "LightTunnel" (MIT, reactbits.dev).
// No dependencies, so it runs under the app's strict Content-Security-Policy (script-src 'self').
const INTRO_SECONDS = 1.8;

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uScale;
uniform float uRatio;
uniform float uTime;
uniform float uDrift;
uniform vec2 uSteer;
uniform float uBend;
uniform float uCount;
uniform float uSwing;
uniform float uWave;
uniform float uWidth;
uniform float uPulseWidth;
uniform float uHead;
uniform float uTail;
uniform float uChance;
uniform float uSpacing;
uniform float uPulseSpeed;
uniform float uFlow;
uniform float uHalo;
uniform float uGlow;
uniform float uBrightness;
uniform float uVariance;
uniform float uBody;
uniform float uFadeNear;
uniform float uFadeFar;
uniform vec3 uCable;
uniform vec3 uPulse;
uniform vec3 uTunnel;
uniform vec3 uSurge;
uniform float uReveal;
uniform float uSeed;
uniform float uOpacity;
out vec4 outColor;

const float TAU = 6.2831853;

float hash(float n) { return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }

vec2 bendAt(float depth) {
  float reach = 1.0 - exp(-max(depth, 0.0) * 0.55);
  vec2 wobble = vec2(sin(uDrift * 0.37 + depth * 0.31), cos(uDrift * 0.29 + depth * 0.23)) * uBend;
  return (wobble + uSteer) * reach;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution - uCenter) / uScale;
  float depth = -log(max(length(p), 1e-5));
  vec2 q = p;
  for (int i = 0; i < 4; i++) { q = p - bendAt(depth); depth = -log(max(length(q), 1e-5)); }
  float r = length(q);
  float px = r * uScale;
  float turn = atan(q.y, q.x) / TAU;
  float s = turn - uSwing - uWave * sin(depth * 1.2 + uDrift * 0.5);
  float cell = floor(s * uCount);
  float spacing = TAU * px / uCount;
  float near = smoothstep(0.55, 1.25, r);
  float width = uWidth * (1.0 + near * 1.2);
  float soft = uRatio * (0.55 + near * 0.9);
  float tight = uRatio * uHalo * (1.0 + near);
  float wide = tight * 4.5;

  float lines = 0.0;
  float body = 0.0;
  vec3 glow = vec3(0.0);
  for (int k = -3; k <= 3; k++) {
    float i = cell + float(k);
    float id = mod(i, uCount);
    float h1 = hash(id);
    float h2 = hash(id + 17.0);
    float h3 = hash(id + 41.0);
    float h4 = hash(id + 73.0);
    float center = (i + 0.5 + (h1 - 0.5) * 0.55) / uCount;
    center += 0.12 * sin(depth * (0.8 + h2 * 0.9) + uDrift * (0.4 + h3 * 0.5) + h4 * TAU) / uCount;
    float d = abs(s - center) * TAU * px;
    float shade = 1.0 + uVariance * (h3 - 0.5) * 0.9;
    float reach = smoothstep(spacing * 2.4, spacing * 1.4, d);
    lines += smoothstep(width + soft, width - soft, d) * shade;
    body += exp(-d / max(spacing * 0.22, 0.001)) * shade * reach;

    float x = depth * uSpacing + uTime * uPulseSpeed * (0.55 + h2 * 0.6) * uFlow + h4 * 7.0;
    float lead = (fract(x) - 0.5) / uSpacing * uFlow;
    float lit = step(hash(id * 3.7 + floor(x) * 13.1), uChance);
    float limit = 0.5 / uSpacing;
    float head = exp(-pow(max(-lead, 0.0) / uHead, 2.0)) * smoothstep(-limit, -limit * 0.8, lead);
    float tail = exp(-max(lead, 0.0) / uTail) * smoothstep(limit, limit * 0.55, lead);
    float pulse = (lead < 0.0 ? head : tail) * lit;
    float ring = uSurge.y * exp(-pow((depth - uSurge.x) / uSurge.z, 2.0));
    pulse = max(pulse, ring);
    float hot = pulse * (lead < 0.0 ? 1.0 : exp(-max(lead, 0.0) / (uTail * 0.35)));
    float core = uPulseWidth * width + 0.35 * uRatio;
    float stroke = smoothstep(core + soft, core - soft, d);
    float bloom = (exp(-d / tight) * 0.7 + exp(-d / wide) * 0.18) * uGlow * reach;
    vec3 tint = mix(uPulse, vec3(1.0), hot * 0.55);
    glow += tint * pulse * (stroke * 1.5 + bloom) * shade;
  }

  float lod = smoothstep(4.0, 1.2, spacing);
  float average = min(2.0 * uWidth / max(spacing, 0.001), 1.0);
  lines = mix(lines, average, lod);
  glow = mix(glow, uPulse * average * 0.6 * uChance, lod);
  body = mix(body, 1.0, lod) * uBody;

  float rr = r * 0.25;
  float fade = smoothstep(0.0, uFadeNear, rr) * smoothstep(uFadeFar, uFadeFar * 0.55, rr);
  fade *= smoothstep(uReveal - 0.6, uReveal, depth);

  vec3 light = (uCable * lines * 0.12 + uTunnel * body * 0.35 + glow) * uBrightness * fade;
  vec3 mapped = (1.0 - exp(-light * 1.4)) * uOpacity;
  outColor = vec4(mapped, max(mapped.r, max(mapped.g, mapped.b)));
}`;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return [1, 1, 1];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
  gl.deleteShader(s);
  return null;
}

/**
 * Mount the tunnel into `container` (which should be position:relative). Returns a cleanup function,
 * or null if WebGL2 is unavailable. Colours can be changed later via the returned `setColors`.
 */
export function mountLightTunnel(container, opts = {}) {
  const o = {
    cable: '#BEB7A7', pulse: '#E7E2CE', tunnel: '#3B507D', tunnelOpacity: 0.35,
    speed: 0.1, flow: -1, pulseSpeed: 2, pulseLength: 0.28, pulseBlend: 0.6, pulseWidth: 1,
    pulseDensity: 0.5, cableCount: 56, thickness: 0.35, rimWidth: 0.15, waviness: 0.3, sway: 0.5,
    bend: 0.4, size: 1, glow: 1, fadeNear: 0.5, fadeFar: 2, brightness: 1, opacity: 1,
    mouseStrength: 0.1, ...opts,
  };
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;

  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vs || !fs) return null;
  gl.attachShader(program, vs); gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const info = gl.getActiveUniform(program, i);
    u[info.name] = gl.getUniformLocation(program, info.name);
  }
  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  container.prepend(canvas);

  let colors = { cable: hexToRgb(o.cable), pulse: hexToRgb(o.pulse), tunnel: hexToRgb(o.tunnel) };
  const reduce = document.documentElement.dataset.motion === 'reduce';
  const pointer = { x: 0, y: 0, inside: false };
  const steer = { x: 0, y: 0 };
  const surge = { age: 10 };
  let time = 0, drift = 0, reveal = reduce ? 1 : 0, raf = 0, last = 0, visible = true;

  const render = () => {
    const width = canvas.width, height = canvas.height;
    const ratio = width / Math.max(1, container.clientWidth);
    const minSide = Math.min(width, height);
    const travel = surge.age * 2.6;
    const surgeDepth = o.flow > 0 ? 3.4 - travel : -0.6 + travel;
    const surgeLevel = surge.age < 2.4 ? Math.min(1, surge.age / 0.12) * Math.exp(-surge.age * 1.1) : 0;
    const eased = reveal * reveal * (3 - 2 * reveal);
    const len = o.pulseLength * 1.2;
    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.uniform2f(u.uResolution, width, height);
    gl.uniform2f(u.uCenter, 0, 0);
    gl.uniform1f(u.uScale, minSide * 0.5 * o.size);
    gl.uniform1f(u.uRatio, ratio);
    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uDrift, drift);
    gl.uniform2f(u.uSteer, steer.x, steer.y);
    gl.uniform1f(u.uBend, o.bend * 0.45);
    gl.uniform1f(u.uCount, o.cableCount);
    gl.uniform1f(u.uSwing, (Math.sin(drift * 0.9) * o.sway * 0.5) / (Math.PI * 2));
    gl.uniform1f(u.uWave, o.waviness * 0.15);
    gl.uniform1f(u.uWidth, (0.25 + o.thickness * 1.5) * ratio);
    gl.uniform1f(u.uPulseWidth, 0.6 + o.pulseWidth * 0.9);
    gl.uniform1f(u.uHead, len * (0.08 + o.pulseBlend * 0.22));
    gl.uniform1f(u.uTail, len * (0.5 + o.pulseBlend * 0.7));
    gl.uniform1f(u.uChance, o.pulseDensity);
    gl.uniform1f(u.uSpacing, 0.4);
    gl.uniform1f(u.uPulseSpeed, o.pulseSpeed * 4);
    gl.uniform1f(u.uFlow, o.flow);
    gl.uniform1f(u.uHalo, 1.2 + o.rimWidth * 8);
    gl.uniform1f(u.uGlow, o.glow);
    gl.uniform1f(u.uBrightness, o.brightness);
    gl.uniform1f(u.uVariance, 1);
    gl.uniform1f(u.uBody, o.tunnelOpacity);
    gl.uniform1f(u.uFadeNear, o.fadeNear);
    gl.uniform1f(u.uFadeFar, o.fadeFar);
    gl.uniform3fv(u.uCable, colors.cable);
    gl.uniform3fv(u.uPulse, colors.pulse);
    gl.uniform3fv(u.uTunnel, colors.tunnel);
    gl.uniform3f(u.uSurge, surgeDepth, surgeLevel, 0.22);
    gl.uniform1f(u.uReveal, 1.7 - eased * 3.6);
    gl.uniform1f(u.uSeed, 0);
    gl.uniform1f(u.uOpacity, o.opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = now => {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
    last = now;
    const motion = reduce ? 0 : 1;
    time += dt * o.speed * motion;
    drift += dt * (o.speed + 0.2) * motion;
    surge.age += dt;
    if (reveal < 1) reveal = Math.min(1, reveal + dt / INTRO_SECONDS);
    const reach = o.mouseStrength * 2.5;
    const tx = pointer.inside && !reduce ? pointer.x * reach : 0;
    const ty = pointer.inside && !reduce ? pointer.y * reach : 0;
    const follow = 1 - Math.exp(-dt / 0.6);
    steer.x += (tx - steer.x) * follow;
    steer.y += (ty - steer.y) * follow;
    render();
    const settled = Math.abs(tx - steer.x) < 5e-4 && Math.abs(ty - steer.y) < 5e-4;
    if (motion || !settled || reveal < 1 || surge.age < 2.4) raf = requestAnimationFrame(frame);
    else last = 0;
  };
  const wake = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(container.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(container.clientHeight * dpr));
    render(); wake();
  };
  const locate = e => {
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    const scale = Math.max(1, Math.min(rect.width, rect.height) * 0.5);
    pointer.x = (x - rect.width / 2) / scale;
    pointer.y = (rect.height / 2 - y) / scale;
  };
  const onMove = e => { locate(e); wake(); };
  const onDown = e => {
    locate(e);
    if (!pointer.inside || reduce || e.target.closest('a,button,input')) return;
    surge.age = 0; wake();
  };
  const onLeave = () => { pointer.inside = false; };
  const onVis = () => { last = 0; wake(); };

  const ro = new ResizeObserver(resize); ro.observe(container);
  const io = new IntersectionObserver(es => { visible = es.some(x => x.isIntersecting); if (visible) { last = 0; wake(); } });
  io.observe(container);
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerdown', onDown, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);
  document.addEventListener('visibilitychange', onVis);
  resize();

  return {
    setColors(c) { colors = { cable: hexToRgb(c.cable), pulse: hexToRgb(c.pulse), tunnel: hexToRgb(c.tunnel) }; render(); wake(); },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      removeEventListener('pointermove', onMove); removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVis);
      gl.deleteProgram(program); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao);
      canvas.remove();
    },
  };
}
