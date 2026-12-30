"use strict";
/* The view into the chip: a small WebGL 2 renderer (boxes, one shadow, fog, point lights, bloom) and the scene.
   Every light is a reading or a street lamp. Left: CPU cores. Back: RAM. Right: GPU. Middle: a district for each app,
   with more buildings for more RAM, taller and brighter ones for more CPU, and a yellow edge for GPU use.
   Macs with fans get fans that turn with the real ones; clicking them opens the fan controls. */
const Chip = (() => {
const FLOATS = 13, LIGHTS = 28, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k;
const seeded = s => () => ((s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, ((s ^ s >>> 13) >>> 0) / 4294967296));
/* Colours are given as sRGB and lit in linear light. */
const seen = new Map(), hex = h => { let c = seen.get(h); if (!c) seen.set(h, c = [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2)); return c; };
const lerp = mix;
const M = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
  persp(f, a, n, z) { const t = 1 / Math.tan(f / 2); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (z + n) / (n - z), -1, 0, 0, 2 * z * n / (n - z), 0]); },
  ortho(s, n, f) { return new Float32Array([1 / s, 0, 0, 0, 0, 1 / s, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]); },
  look(e, t, up) { const z = V.norm(V.sub(e, t)), x = V.norm(V.cross(up, z)), y = V.cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -V.dot(x, e), -V.dot(y, e), -V.dot(z, e), 1]); },
};
const V = { sub: (a, b) => a.map((v, i) => v - b[i]), add: (a, b) => a.map((v, i) => v + b[i]), mul: (a, k) => a.map(v => v * k), dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm: a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); }, mix: (a, b, k) => a.map((v, i) => mix(v, b[i], k)) };

const BOX_VS = `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec3 p; layout(location=3) in vec3 s; layout(location=4) in vec3 c; layout(location=5) in vec4 m;
uniform mat4 vp, lvp; out vec3 L, N, W, C, S; flat out vec4 K; out vec4 Q;
void main(){ L=a*s; N=n; W=L+p; C=c; S=s; K=m; Q=lvp*vec4(W+n*.12,1.); gl_Position=vp*vec4(W,1.); }`;
const BOX_FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 L, N, W, C, S; flat in vec4 K; in vec4 Q; out vec4 o;
uniform vec3 eye, sun, sunC, sky, fogC, winC, hotC, memC; uniform vec4 lp[${LIGHTS}]; uniform vec3 lc[${LIGHTS}]; uniform int ln; uniform float fogD, time, gpu, floorGlow; uniform sampler2DShadow sm;
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float shade(){ vec3 q=Q.xyz/Q.w*.5+.5; if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))) return 1.; float s=0.; for(int i=0;i<4;i++) s+=texture(sm,vec3(q.xy+(vec2(i&1,i>>1)-.5)*.0009,q.z-.0012)); return s*.25; }
float line(float v,float w){ float f=fwidth(v); return 1.-smoothstep(w,w+f*1.2,abs(v)); }
void main(){
  vec3 n=N, base=C, em=vec3(0.); float kind=K.x, glow=K.y, seed=K.z, lit=K.w; bool top=n.y>.5, side=abs(n.y)<.5;
  vec2 f = side ? vec2(abs(n.x)>.5?L.z:L.x, L.y) : L.xz; vec2 hs = side ? vec2(abs(n.x)>.5?S.z:S.x, S.y) : S.xz;
  vec2 e = side ? vec2(hs.x*.5-abs(f.x), min(f.y,hs.y-f.y)) : hs*.5-abs(f);
  float ed=min(e.x,e.y), px=length(fwidth(W));
  if(kind<.5||(kind>.5&&kind<1.5)){ float r=1.-smoothstep(.05,.05+px*1.2,ed); base=mix(base,base*1.5+.03,r*.55*smoothstep(.6,.05,px)); }
  if(kind>.5&&kind<1.5){
    if(side){ vec2 g=vec2(.46,.62), q=f/g+vec2(50.5,.0), id=floor(q), u=abs(fract(q)-.5); float on=step(h(id+seed*vec2(17.,31.)),lit), tw=.55+.45*h(id*1.7+seed);
      float a=step(u.x,.30)*step(u.y,.27), k=smoothstep(.25,.85,max(fwidth(q.x),fwidth(q.y))); float band=step(.35,f.y)*step(.3,hs.y-f.y)*step(.12,hs.x*.5-abs(f.x));
      base=mix(base,base*.55,a*(1.-k)*band*.7); em+=winC*mix(a*on*tw,.324*lit*.75,k)*band*(.7+glow); }
    else { vec2 u=abs(L.xz)/(S.xz*.5); float r=max(u.x,u.y); base*=r>.8?1.18:.86; base=mix(base,base*1.35,step(h(floor(L.xz*2.)+seed),.16)*step(r,.72)); }
  }
  if(kind>1.5&&kind<2.5){ em=base*glow*(top?1.12:abs(n.x)>.5?.5:.74); base*=.15; }
  if(kind>2.5&&kind<3.5){ // memory slab: rows of contacts that light up
    vec2 q=f*(max(hs.x,hs.y)>60.?vec2(.42,1./hs.y):vec2(1.6)); vec2 u=abs(fract(q)-.5); float k=smoothstep(.3,.9,fwidth(q.x)); float a=mix(step(u.x,.36)*step(u.y,.34),.41,k); float w=.65+.35*sin(floor(q.x)*.7+time*1.6+seed*9.); em+=memC*a*lit*w*(.35+glow); base=mix(base,base*1.7,a*.4); }
  if(kind>4.5){ if(top){ float q=1.-clamp(length(L.xz)/(S.x*.5),0.,1.); em+=hotC*q*q*glow*(base+.04); } }
  else if(kind>3.5){ // die surface: blocks of fine wiring at two scales
    vec2 w=W.xz; vec2 c1=floor(w/7.), c2=floor(w/1.75); float a=h(c1), b=h(c2+3.); vec2 r=a>.5?w:w.yx; float ln=mix(3.,7.,floor(b*3.)/2.); float q=r.x*ln; float k=smoothstep(.25,.8,fwidth(q));
    float wires=mix(step(.62,fract(q)),.38,k)*step(.22,b); vec2 g=min(fract(w/7.),1.-fract(w/7.))*7.; float street=1.-smoothstep(.16,.16+px,min(g.x,g.y));
    base*=.8+.35*h(c2*1.3); base=mix(base,hotC*.28+base*.9,wires*.28); base*=1.-street*.45;
    float pulse=step(.985,fract(r.y*.045+h(vec2(floor(q),c1.x))*9.-time*(.12+.1*b)))*step(.5,fract(q))*(1.-k); em+=hotC*pulse*1.1*floorGlow;
    em+=winC*gpu*floorGlow*(.10+.5*pow(h(c2+floor(time*2.+h(c2)*8.)),14.)); }
  float d=max(dot(n,sun),0.); if(d>0.) d*=shade();
  float ao=side?mix(.5,1.,smoothstep(0.,5.,W.y)):1.;
  vec3 col=base*(sunC*d+sky*(.62+.38*n.y)*ao)+em; if(side) col+=base*hotC*floorGlow*exp(-W.y*.28)*1.3;
  for(int i=0;i<ln;i++){ vec3 v=lp[i].xyz-W; float l=length(v), q=max(0.,1.-l/lp[i].w); col+=(base+.012)*lc[i]*q*q*(.25+.75*max(dot(n,v/l),0.)); }
  float ds=length(W-eye)/fogD; o=vec4(mix(fogC,col,exp(-ds*ds)),1.); }`;
const DEPTH_FS = `#version 300 es
precision mediump float; void main(){}`;
const LOGO_VS = `#version 300 es
layout(location=0) in vec2 a; layout(location=1) in vec3 p; layout(location=2) in vec3 r; layout(location=3) in vec3 u; layout(location=4) in vec2 t; uniform mat4 vp; out vec2 U,V; out vec3 W; flat out float g;
void main(){ W=p+r*a.x+u*a.y; V=a; U=(vec2(mod(t.x,4.),floor(t.x/4.))+vec2(a.x*.5+.5,.5-a.y*.5))/4.; g=t.y; gl_Position=vp*vec4(W,1.); }`;
const LOGO_FS = `#version 300 es
precision highp float; in vec2 U,V; in vec3 W; flat in float g; uniform sampler2D tex; uniform vec3 eye,fogC; uniform float fogD; out vec4 o;
void main(){ vec4 c=texture(tex,U); if(c.a<.5) discard; float d=length(W-eye)/fogD; o=vec4(mix(fogC,pow(c.rgb,vec3(2.2))*g,exp(-d*d)),1.); }`;
const QUAD_VS = `#version 300 es
out vec2 u; void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); u=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
const BLUR_FS = `#version 300 es
precision highp float; in vec2 u; uniform sampler2D tex; uniform vec2 step_; uniform float cut; out vec4 o;
void main(){ vec3 c=vec3(0.); float w=0.; for(int i=-6;i<=6;i++){ float k=exp(-float(i*i)/14.); vec3 s=texture(tex,u+step_*float(i)).rgb; if(cut>0.) s=max(s-cut,0.); c+=min(s,vec3(6.))*k; w+=k; } o=vec4(c/w,1.); }`;
const POST_FS = `#version 300 es
precision highp float; in vec2 u; uniform sampler2D tex,b1,b2; uniform float bloom,vig,expo; out vec4 o;
void main(){ vec3 c=texture(tex,u).rgb+(texture(b1,u).rgb+texture(b2,u).rgb*1.4)*bloom; vec2 q=u-.5; c*=(1.-vig*dot(q,q)*1.7)*expo; c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); c=pow(clamp(c,0.,1.),vec3(1./2.2)); c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/200.; o=vec4(c,1.); }`;

class Boxes {
  constructor(r, max) { this.r = r; this.data = new Float32Array(max * FLOATS); this.n = 0; const g = r.g; this.vao = g.createVertexArray(); this.buf = g.createBuffer(); g.bindVertexArray(this.vao);
    g.bindBuffer(g.ARRAY_BUFFER, r.cube); for (const i of [0, 1]) { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, 3, g.FLOAT, false, 24, i * 12); }
    g.bindBuffer(g.ARRAY_BUFFER, this.buf); g.bufferData(g.ARRAY_BUFFER, this.data.byteLength, g.DYNAMIC_DRAW);
    [[2, 3, 0], [3, 3, 3], [4, 3, 6], [5, 4, 9]].forEach(([i, n, o]) => { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, FLOATS * 4, o * 4); g.vertexAttribDivisor(i, 1); }); }
  clear() { this.n = 0; }
  /* x, z: centre. y: bottom. kinds: 0 plain, 1 building, 2 light, 3 memory, 4 die surface */
  add(x, y, z, w, h, d, c, kind = 0, glow = 0, seed = 0, lit = 0) { if ((this.n + 1) * FLOATS > this.data.length) return; this.data.set([x, y, z, w, h, d, c[0], c[1], c[2], kind, glow, seed, lit], this.n++ * FLOATS); }
  send() { const g = this.r.g; g.bindBuffer(g.ARRAY_BUFFER, this.buf); g.bufferSubData(g.ARRAY_BUFFER, 0, this.data.subarray(0, this.n * FLOATS)); }
  draw() { const g = this.r.g; if (!this.n) return; g.bindVertexArray(this.vao); g.drawArraysInstanced(g.TRIANGLES, 0, 36, this.n); }
}

class Renderer {
  constructor(canvas, look) {
    this.c = canvas; this.look = look; const g = this.g = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!g) throw Error("no WebGL 2"); this.level = 0; this.turn = 0; this.hdr = !!g.getExtension("EXT_color_buffer_float"); g.getExtension("OES_texture_float_linear");
    const v = []; for (const [n, a, b] of [[[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]])
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { const p = n.map((q, i) => (q + a[i] * s + b[i] * t) / 2); v.push(p[0], p[1] + .5, p[2], ...n); }
    this.cube = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, this.cube); g.bufferData(g.ARRAY_BUFFER, new Float32Array(v), g.STATIC_DRAW);
    this.box = this.prog(BOX_VS, BOX_FS); this.depth = this.prog(BOX_VS, DEPTH_FS); this.logo = this.prog(LOGO_VS, LOGO_FS); this.blur = this.prog(QUAD_VS, BLUR_FS); this.post = this.prog(QUAD_VS, POST_FS); this.empty = g.createVertexArray();
    this.still = new Boxes(this, 6000); this.live = new Boxes(this, 6000); this.logos = []; this.lights = [];
    const S = 2048; this.sm = g.createTexture(); g.bindTexture(g.TEXTURE_2D, this.sm); g.texStorage2D(g.TEXTURE_2D, 1, g.DEPTH_COMPONENT24, S, S); for (const [k, q] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_COMPARE_MODE, g.COMPARE_REF_TO_TEXTURE], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, q);
    this.smf = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, this.smf); g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, this.sm, 0); g.drawBuffers([g.NONE]);
    this.lv = g.createVertexArray(); g.bindVertexArray(this.lv); const q = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, q); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    this.lb = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, this.lb); [[1, 3, 0], [2, 3, 3], [3, 3, 6], [4, 2, 9]].forEach(([i, n, o]) => { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, 44, o * 4); g.vertexAttribDivisor(i, 1); });
    this.atlas = document.createElement("canvas"); this.atlas.width = this.atlas.height = 1024; this.tex = g.createTexture(); this.slots = new Map(); this.size = ""; this.rotor();
  }
  prog(v, f) { const g = this.g, p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(x)); g.attachShader(p, x); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) { const n = g.getActiveUniform(p, i).name; u[n] = g.getUniformLocation(p, n); } return { p, u }; }
  /* One square of the atlas per app: its logo on a light plate, or its first letter. */
  slot(key, letter, color, img, keep) {
    const face = letter + color + !!img?.width; let s = this.slots.get(key);
    if (!s) { let i = this.slots.size; if (i > 14) { const [k, old] = [...this.slots].find(([k]) => !keep.has(k)) ?? [...this.slots][0]; this.slots.delete(k); i = old.i; } this.slots.set(key, s = { i }); }
    if (s.face === face) return s.i; s.face = face;
    const x = this.atlas.getContext("2d"), X = s.i % 4 * 256, Y = (s.i >> 2) * 256, g = this.g; x.clearRect(X, Y, 256, 256); x.fillStyle = img?.width ? "#fff" : color; x.beginPath(); x.roundRect(X + 6, Y + 6, 244, 244, 54); x.fill();
    if (img?.width) x.drawImage(img, X + 26, Y + 26, 204, 204); else { x.fillStyle = "#fff"; x.font = "700 150px system-ui, sans-serif"; x.textAlign = "center"; x.fillText(letter, X + 128, Y + 181); }
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.tex); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, this.atlas); g.generateMipmap(g.TEXTURE_2D); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    return s.i;
  }
  /* The last square of the atlas holds the fan blades. */
  rotor() {
    const x = this.atlas.getContext("2d"); x.save(); x.translate(896, 896); for (let i = 0; i < 7; i++) { x.rotate(Math.PI * 2 / 7); const q = x.createLinearGradient(-20, 0, 60, 0); q.addColorStop(0, "#F3F7F5"); q.addColorStop(1, "#7E9492"); x.fillStyle = q; x.beginPath(); x.moveTo(-6, -22); x.quadraticCurveTo(-24, -80, 6, -122); x.quadraticCurveTo(44, -118, 58, -102); x.quadraticCurveTo(26, -68, 22, -14); x.closePath(); x.fill(); }
    x.fillStyle = "#2B3A3B"; x.beginPath(); x.arc(0, 0, 32, 0, 7); x.fill(); x.fillStyle = "#DDE7E4"; x.beginPath(); x.arc(0, 0, 13, 0, 7); x.fill(); x.restore();
  }
  target(w, h) { const g = this.g, f = g.createFramebuffer(), t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, 1, this.hdr ? g.RGBA16F : g.RGBA8, w, h); for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.LINEAR); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); return { f, t, w, h }; }
  fit() {
    // Slower graphics chips get fewer pixels, then no smoothing.
    const g = this.g, d = Math.min(devicePixelRatio || 1, [1.5, 1, .75][this.level]), w = Math.max(2, this.c.clientWidth * d | 0), h = Math.max(2, this.c.clientHeight * d | 0), k = [w, h, this.level].join(); if (k === this.size) return; this.size = k; this.c.width = w; this.c.height = h; this.w = w; this.h = h;
    for (const t of this.all ?? []) { g.deleteFramebuffer(t.f); g.deleteTexture(t.t); } if (this.ms) { g.deleteFramebuffer(this.ms); this.rb.forEach(r => g.deleteRenderbuffer(r)); }
    this.full = this.target(w, h); const a = Math.max(2, w >> 2), b = Math.max(2, h >> 2), e = Math.max(2, w >> 4), q = Math.max(2, h >> 4); this.a = this.target(a, b); this.b = this.target(a, b); this.d = this.target(e, q); this.e = this.target(e, q); this.all = [this.full, this.a, this.b, this.d, this.e];
    this.ms = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, this.ms); this.rb = [[this.hdr ? g.RGBA16F : g.RGBA8, g.COLOR_ATTACHMENT0], [g.DEPTH_COMPONENT24, g.DEPTH_ATTACHMENT]].map(([f, at]) => { const r = g.createRenderbuffer(); g.bindRenderbuffer(g.RENDERBUFFER, r); g.renderbufferStorageMultisample(g.RENDERBUFFER, this.level > 1 ? 0 : 4, f, w, h); g.framebufferRenderbuffer(g.FRAMEBUFFER, at, g.RENDERBUFFER, r); return r; });
  }
  frame(cam, time, gpu) {
    this.fit(); const g = this.g, k = this.look, set = (u, v) => u && (typeof v === "number" ? g.uniform1f(u, v) : v.length === 16 ? g.uniformMatrix4fv(u, false, v) : v.length === 3 ? g.uniform3fv(u, v) : g.uniform2fv(u, v));
    this.vp = M.mul(M.persp(cam.fov, this.w / this.h, 1, 600), M.look(cam.eye, cam.at, cam.up ?? [0, 1, 0]));
    const sun = V.norm(k.sun), lvp = M.mul(M.ortho(k.reach, 1, 400), M.look(V.add(k.centre, V.mul(sun, 180)), k.centre, [0, 0, -1])); this.live.send();
    g.enable(g.DEPTH_TEST); g.disable(g.CULL_FACE); if (this.turn++ % 6 === 0) { g.bindFramebuffer(g.FRAMEBUFFER, this.smf); g.viewport(0, 0, 2048, 2048); g.clear(g.DEPTH_BUFFER_BIT); g.useProgram(this.depth.p); set(this.depth.u.vp, lvp); this.still.draw(); this.live.draw(); } // shadows change slowly
    g.bindFramebuffer(g.FRAMEBUFFER, this.ms); g.viewport(0, 0, this.w, this.h); g.clearColor(...k.fog, 1); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    const u = this.box.u; g.useProgram(this.box.p); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.sm); g.uniform1i(u.sm, 0);
    for (const [n, v] of Object.entries({ vp: this.vp, lvp, eye: cam.eye, sun, sunC: k.sunC, sky: k.sky, fogC: k.fog, winC: k.win, hotC: k.hot, fogD: k.fogD, time, gpu, floorGlow: k.floorGlow, memC: k.mem ?? k.hot })) set(u[n], v); const N = Math.min(LIGHTS, this.lights.length); g.uniform1i(u.ln, N); if (N) { const l = this.lights.slice(0, N); g.uniform4fv(u["lp[0]"], l.flatMap(q => q.slice(0, 4))); g.uniform3fv(u["lc[0]"], l.flatMap(q => q.slice(4))); } this.still.draw(); this.live.draw();
    if (this.logos.length) { const l = this.logo.u; g.useProgram(this.logo.p); g.bindTexture(g.TEXTURE_2D, this.tex); set(l.vp, this.vp); set(l.eye, cam.eye); set(l.fogC, k.fog); set(l.fogD, k.fogD); g.bindVertexArray(this.lv); g.bindBuffer(g.ARRAY_BUFFER, this.lb); g.bufferData(g.ARRAY_BUFFER, new Float32Array(this.logos.flat()), g.DYNAMIC_DRAW); g.drawArraysInstanced(g.TRIANGLES, 0, 6, this.logos.length); }
    g.bindFramebuffer(g.READ_FRAMEBUFFER, this.ms); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, this.full.f); g.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, g.COLOR_BUFFER_BIT, g.NEAREST);
    g.disable(g.DEPTH_TEST); g.bindVertexArray(this.empty); g.useProgram(this.blur.p);
    const pass = (from, to, x, y, cut) => { g.bindFramebuffer(g.FRAMEBUFFER, to.f); g.viewport(0, 0, to.w, to.h); g.bindTexture(g.TEXTURE_2D, from.t); g.uniform2f(this.blur.u.step_, x / to.w, y / to.h); g.uniform1f(this.blur.u.cut, cut); g.drawArrays(g.TRIANGLES, 0, 3); };
    pass(this.full, this.b, 1, 0, k.cut); pass(this.b, this.a, 0, 1, 0); pass(this.a, this.e, 1, 0, 0); pass(this.e, this.d, 0, 1, 0);
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, this.w, this.h); g.useProgram(this.post.p); [this.full, this.a, this.d].forEach((t, i) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t.t); g.uniform1i(this.post.u[["tex", "b1", "b2"][i]], i); }); g.activeTexture(g.TEXTURE0);
    g.uniform1f(this.post.u.bloom, k.bloom); g.uniform1f(this.post.u.vig, k.vig); g.uniform1f(this.post.u.expo, k.expo ?? 1); g.drawArrays(g.TRIANGLES, 0, 3);
  }
  project(p) { const m = this.vp, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; if (w < 1) return null; return [(.5 + .5 * (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w) * this.c.clientWidth, (.5 - .5 * (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) * this.c.clientHeight, w]; }
}

/* Places on the map, biggest first: x, z, and how many lots wide and deep. The last one is for all the other apps. */
const LOT = 3.05, SHOWN = 10, YARD = [-15.5, -10.5, 19, 15];
const SLOTS = [[-16, -11, 6, 5], [5.4, -11, 5, 5], [21.5, -11, 4, 5], [-21, 7.4, 4, 2], [-7.4, 7.4, 4, 2], [5.4, 7.4, 3, 2], [14.9, 7.4, 2, 2], [24.6, 7.4, 2, 2], [-21.5, 18.6, 3, 2], [-10.5, 18.6, 3, 2], [-.6, 18.6, 2, 2]], REST = 10;
const LOOKS = {
  night: { fog: hex("#101A1B"), fogD: 300, sun: [-.62, 1, .3], sunC: [.17, .22, .23], sky: [.1, .135, .14], win: hex("#FFCB85"), hot: hex("#FFB062"), mem: hex("#5CC4E0"), floorGlow: 0, bloom: .42, cut: .8, vig: .42, expo: 1.3,
    lamps: 1, pad: hex("#39494A"), top: hex("#2C3A3B"), dark: hex("#1D2829"), ground: hex("#1C2727"), road: hex("#141C1D"), free: hex("#3A4B4A"), far: hex("#41534F"), farLit: .3, tint: hex("#84928F"), pale: .4, cell: hex("#3A4A4A"), ram: hex("#2B3A3C"), ramOn: hex("#2A5D70"), car: hex("#566668"), stand: hex("#1A2425"), logo: .92 },
  day: { fog: hex("#C3D0C8"), fogD: 480, sun: [-.62, 1, .3], sunC: [1.9, 1.78, 1.52], sky: [.36, .43, .43], win: hex("#FFB45E"), hot: hex("#C96A2C"), mem: hex("#7FC4DA"), floorGlow: .22, bloom: .14, cut: 1.15, vig: .16, expo: .82,
    lamps: 0, pad: hex("#8FA39A"), top: hex("#B9C6BF"), dark: hex("#4C5D58"), ground: hex("#A5B5AC"), road: hex("#6F827A"), free: hex("#A9BAB1"), far: hex("#9DB0A7"), farLit: 0, tint: hex("#DCE3DE"), pale: .22, cell: hex("#6E807A"), ram: hex("#A3B1AA"), ramOn: hex("#2E6F8C"), car: hex("#F1F4F0"), stand: hex("#5D6F69"), logo: 1.9 },
};
for (const k of Object.values(LOOKS)) Object.assign(k, { reach: 92, centre: [0, 0, -4] });
const ORANGE = hex("#FF8A3A"), GREEN = hex("#3FCF9A"), YELLOW = hex("#F6C445"), BLUE = hex("#5CC4E0"), AVENUES = [-52, -13, 26, 64], CROSS = [-78, -118];

/* Fills a w by h area with n tiles, as close to 3:2 as they will go. */
function fit(n, w, h) {
  let best = 0, cols = 1; for (let c = 1; c <= n; c++) { const k = Math.min(w / c / 1.5, h / Math.ceil(n / c)); if (k > best) { best = k; cols = c; } }
  return { cols, w: w / cols, h: Math.min(h / Math.ceil(n / cols), w / cols * 1.25) };
}

class Chip {
  /* False where 3D would be missing, or drawn by the processor instead of the graphics chip. */
  static works() {
    try {
      const g = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true }); if (!g) return false;
      const e = g.getExtension("WEBGL_debug_renderer_info"), name = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER)); g.getExtension("WEBGL_lose_context")?.loseContext();
      return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
    } catch { return false; }
  }

  constructor(root, onPick) {
    this.root = root; this.cv = $("canvas", root); this.look = LOOKS.night; this.r = new Renderer(this.cv, this.look); this.onPick = onPick;
    this.icons = new Map(); this.apps = []; this.known = new Map(); this.tags = new Map(); this.cores = []; this.picked = null; this.planAt = -1e9; this.t = this.last = 0; this.slow = 0;
    this.gpu = this.share = 0; this.fan = null; this.fans = []; this.eye = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 }; this.calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
    this.box = el("div"); this.box.id = "tags"; this.cv.after(this.box); this.gauges = [["#g-cpu", [-45, 2, -24.5]], ["#g-mem", [0, 7, -41]], ["#g-gpu", [45, 2, -24.5]]].map(([q, p]) => ({ e: $(q), p }));
    this.cv.addEventListener("webglcontextlost", e => e.preventDefault()); this.cv.addEventListener("webglcontextrestored", () => location.reload());
    this.input();
    // Drawing is most of what Chip Activity costs, so it slows down when you are working in another window.
    const loop = now => { setTimeout(() => requestAnimationFrame(loop), this.calm ? 400 : document.hasFocus() ? 42 : 117); this.frame(now); };
    requestAnimationFrame(loop);
  }

  theme(name) { this.look = this.r.look = LOOKS[name] ?? LOOKS.night; if (this.cores.length) this.build(); }

  // MARK: data

  update(s, label) {
    this.label = label; this.gpuTo = s.gpu ?? 0; this.share = s.mem_used / s.mem_total;
    const was = this.cores; this.cores = s.cores.map((c, i) => ({ ...c, now: was[i]?.now ?? 0 }));
    const gb = s.mem_total / 2 ** 30; let unit = .5; while (gb / unit > 32) unit *= 2; const banks = Math.max(2, Math.round(gb / unit)), key = [banks, ...s.cores.map(c => +c.performance)].join("");
    this.lotSize = s.mem_total / 110; if (key !== this.key) { this.key = key; this.banks = banks; this.build(); }
    const live = new Map(s.groups.filter(g => g.count).map(g => [g.id, g]));
    for (const a of this.apps) if (live.has(a.id)) a.g = live.get(a.id);
    if (this.stale(live)) this.replan(live);
    const rest = this.apps.find(a => a.id === "rest"); if (rest) rest.g = this.sumRest(live);
    for (const a of this.apps) this.dress(a);
    if (!this.cam) this.frame(performance.now()); // do not wait for the first animation frame
  }

  /* What the fan sensors say, or null on machines without fans that can be read. */
  setFan(f) {
    this.fan = f; const n = Math.min(2, f?.rpm.length ?? 0); if (n === this.fans.length) return;
    this.fans = n > 1 ? [{ x: 13.2 }, { x: 23.8 }] : n ? [{ x: 18.5 }] : []; this.fans.forEach(q => { q.z = 18.6; q.spin = 0; q.rpm = 0; }); if (this.cores.length) this.build();
  }

  sumRest(live) {
    const here = new Set(this.apps.map(a => a.id)), g = { id: "rest", kind: "rest", cpu: 0, mem: 0, gpu: 0, count: 0, apps: 0, workers: [], controllable: false };
    for (const o of live.values()) if (!here.has(o.id)) { g.cpu += o.cpu; g.mem += o.mem; g.gpu += o.gpu; g.count += o.count; g.apps++; }
    return g;
  }

  /* Biggest by memory, plus whatever is busy, so both kinds of heavy app get land. */
  chosen(live) {
    const all = [...live.values()], here = new Set(this.apps.map(a => a.id)), score = g => g.mem / 2 ** 30 + g.cpu * 1.5 + (here.has(g.id) ? .35 : 0);
    const must = all.filter(g => g.kind === "training" || g.id === this.picked), rest = all.filter(g => !must.includes(g)).sort((a, b) => score(b) - score(a));
    return [...must.sort((a, b) => b.cpu - a.cpu), ...rest].slice(0, SHOWN);
  }

  stale(live) {
    const own = this.apps.filter(a => a.id !== "rest"); if (!own.length || own.some(a => !live.has(a.id))) return true;
    const here = new Set(own.map(a => a.id)); if (this.picked && live.has(this.picked) && !here.has(this.picked)) return true;
    // Moving house is distracting, so it waits for a clear difference.
    const age = performance.now() - this.planAt; if (age < 20000) return false;
    return this.chosen(live).some(g => !here.has(g.id)) || age > 60000 && this.crowded(own);
  }
  crowded(own) { return own.some(a => own.some(b => a.slot > 0 && b.slot > 0 && a.slot < b.slot && SLOTS[a.slot][2] * SLOTS[a.slot][3] > SLOTS[b.slot][2] * SLOTS[b.slot][3] && b.g.mem > a.g.mem * 1.6 + 3e8)); }

  replan(live) {
    this.planAt = performance.now(); const list = this.chosen(live), old = new Map(this.apps.map(a => [a.id, a])), lead = list.find(g => g.kind === "training"), fresh = this.crowded(this.apps.filter(a => a.id !== "rest" && live.has(a.id)));
    const place = new Map(), free = new Set(SLOTS.keys()); free.delete(REST); if (lead) { place.set(lead.id, 0); free.delete(0); }
    if (!fresh) for (const g of list) { const s = old.get(g.id)?.slot; if (s != null && free.has(s) && !place.has(g.id)) { place.set(g.id, s); free.delete(s); } }
    for (const g of list.filter(g => !place.has(g.id)).sort((a, b) => b.mem - a.mem)) { const s = Math.min(...free); place.set(g.id, s); free.delete(s); }
    this.apps = list.map(g => { const slot = place.get(g.id), a = old.get(g.id), yard = g === lead; return a && a.slot === slot && a.yard === yard ? Object.assign(a, { g }) : this.settle({ id: g.id, g, slot, yard, cpu: 0 }); });
    const others = [...live.values()].some(g => !place.has(g.id)); if (others) this.apps.push(old.get("rest") ?? this.settle({ id: "rest", slot: REST, cpu: 0 }));
    const here = new Set(this.apps.map(a => a.id)); for (const [id, e] of this.tags) if (id !== "fan" && !here.has(id)) { e.remove(); this.tags.delete(id); }
  }

  /* Gives an app its lots. The same app always builds the same way. */
  settle(a) {
    let h = 7; for (const c of a.id) h = h * 31 + c.charCodeAt(0) | 0; const r = seeded(h); r(); a.top = 0;
    if (a.yard) { [a.x, a.z, a.w, a.d] = YARD; a.lots = []; return a; }
    const [x, z, nx, nz] = SLOTS[a.slot]; Object.assign(a, { x, z, w: nx * LOT, d: nz * LOT, lots: [] });
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const u = nx > 1 ? i / (nx - 1) * 2 - 1 : 0, v = nz > 1 ? j / (nz - 1) * 2 - 1 : 0; a.lots.push({ x: x + (i - (nx - 1) / 2) * LOT, z: z + (j - (nz - 1) / 2) * LOT, w: LOT * (.62 + r() * .24), d: LOT * (.62 + r() * .24), k: Math.max(.16, (1 - Math.hypot(u, v) * .42) * (.5 + r() * .65)), s: r(), t: r(), h: 0 }); }
    a.lots.sort((p, q) => q.k - p.k); a.lots[0].k = 1.2; return a;
  }

  dress(a) {
    const color = a.id === "rest" ? "#8A9A98" : a.g.kind === "training" ? "#E2703A" : colorOf(a.g, this.icons.get(a.g.icon)), n = Math.min(48, Math.max(1, a.g.workers.length));
    if (a.color !== color || a.theme !== this.look) { a.color = color; a.theme = this.look; a.rgb = V.mix(hex(color), this.look.tint, a.yard ? this.look.pale * .7 : this.look.pale); a.roof = V.mul(a.rgb, 1.2); a.light = a.yard ? ORANGE : V.mix(hex(color), [1, 1, 1], .25); }
    a.want = a.yard ? n : clamp(Math.ceil(a.g.mem / this.lotSize), 1, a.lots.length);
    if (a.yard && a.lots.length !== n) { // one tower for each worker, tallest in the middle of the back row
      const [x, z, w, d] = YARD, cols = Math.ceil(Math.sqrt(n * w / d)), rows = Math.ceil(n / cols), cw = w / cols, cd = d / rows, r = seeded(n * 7 + 1), old = a.lots;
      a.lots = Array.from({ length: n }, (_, i) => { const row = i / cols | 0, here = Math.min(cols, n - row * cols), u = here > 1 ? (i % cols) / (here - 1) * 2 - 1 : 0, v = rows > 1 ? row / (rows - 1) : 0; return { x: x + (i % cols - (here - 1) / 2) * cw, z: z - d / 2 + (row + .5) * cd, w: Math.min(4.4, cw * .92, cd * .92), k: (1 - .3 * u * u) * (1 - .5 * v) * (.88 + r() * .12), v: old[i]?.v ?? 0, h: old[i]?.h ?? 0 }; });
    }
  }

  // MARK: map

  /* Everything that stands still: the parts of the chip, sized for this machine, and the city around them. */
  build() {
    const s = this.r.still, k = this.look, q = seeded(77); s.clear(); this.r.turn = 0; s.add(0, -1, 0, 520, 1, 460, k.ground, 4);
    const slab = (x, z, w, d, c) => { s.add(x, 0, z, w, .5, d, k.pad); s.add(x, .5, z, w - 1.2, .25, d - 1.2, k.top); if (k.lamps) for (const e of [-1, 1]) { s.add(x, .5, z + e * (d / 2 - .3), w, .16, .16, c, 2, .8); s.add(x + e * (w / 2 - .3), .5, z, .16, .16, d, c, 2, .8); } };
    slab(-45, 1, 26, 47, hex("#FF9A45")); slab(45, 1, 26, 47, hex("#F2C14A")); slab(0, 1, 60, 47, hex("#8FA8A4")); slab(0, -33.5, 116, 15, hex("#4FB4D2"));
    // Cores: the performance ones first, the efficiency ones half as big below them.
    const fast = [], small = []; this.cores.forEach((c, i) => (c.performance ? fast : small).push(i)); this.tiles = []; let z = -20.6; const H = 43.4, share = small.length ? clamp(fast.length / (fast.length + small.length * .5), .3, .84) : 1;
    for (const [list, h] of [[fast, H * share], [small, H * (1 - share)]]) if (list.length) { const f = fit(list.length, 23.6, h); list.forEach((i, n) => { const w = f.w * .9, d = f.h * .87, t = { i, x: -56.8 + (n % f.cols + .5) * f.w, z: z + ((n / f.cols | 0) + .5) * f.h, w, d, c: list === fast ? ORANGE : GREEN, nx: w > 8 ? 6 : w > 4 ? 3 : 2, nz: d > 4.6 ? 3 : d > 2.4 ? 2 : 1 }; this.tiles.push(t); s.add(t.x, .7, t.z, w, .5, d, k.dark); }); z += h; }
    for (const q of this.fans) { s.add(q.x, .75, q.z, 10, .5, 10, k.dark); s.add(q.x, 1.2, q.z, 9.2, .12, 9.2, k.cell); for (const u of [-1, 1]) for (const v of [-1, 1]) s.add(q.x + u * 4.4, 1.2, q.z + v * 4.4, .9, 2.2, .9, k.pad); for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2; s.add(q.x + Math.cos(a) * 4.55, 1.2, q.z + Math.sin(a) * 4.55, .78, 1.7, .78, k.pad); } }
    if (!this.fans.length) for (let i = 0; i < 24; i++) s.add(8.4 + (i % 8) * 2.6, .75, 16 + (i / 8 | 0) * 2.6, 2.1, .3, 2.1, k.free);
    const lamp = (x, z, y = .75, c = k.top) => { s.add(x, y, z, .1, 2, .1, hex("#59686A")); if (k.lamps) { s.add(x, y + 2, z, .42, .16, .42, hex("#FFD9A0"), 2, 2.4); s.add(x, y - .02, z, 6.4, .04, 6.4, c, 5, 5); } else s.add(x, y + 2, z, .42, .16, .42, k.car); };
    for (let x = -27; x < 29; x += 6) { lamp(x, 1.2); lamp(x, 12.6); } for (const x of [-28, 13.6, 28.4]) for (let z = -19; z < -3; z += 5.5) lamp(x, z);
    for (const z of [27.6, -44]) s.add(0, 0, z, 126, .06, 4, k.road); for (const x of [-61, 61]) s.add(x, 0, -8.2, 4, .06, 75, k.road);
    for (const x of AVENUES) { s.add(x, 0, -118, 4, .06, 144, k.road); s.add(x, 0, 52, 4, .06, 44, k.road); for (let z = -180; z < 72; z += 9) if (z < -50 || z > 33) lamp(x + 2.6, z, .08, k.road); }
    for (const z of CROSS) { s.add(0, 0, z, 330, .07, 4, k.road); for (let x = -160; x < 160; x += 10) lamp(x, z - 2.6, .08, k.road); } for (let x = -58; x < 60; x += 9) { lamp(x, 30.2, .08, k.road); lamp(x, -46.6, .08, k.road); }
    const taken = (x, z) => Math.abs(x) < 65 && z > -49 && z < 32 || AVENUES.some(a => Math.abs(x - a) < 4.6) || CROSS.some(c => Math.abs(z - c) < 4.6), f = seeded(5), step = 5.4;
    for (let x = -170; x < 170; x += step) for (let z = -190; z < 72; z += step) { const v = f(), w = f(), h = f(), d = f(); if (v < .16 || taken(x, z)) continue; s.add(x, 0, z, step * (.5 + w * .42), 5.2 * (.15 + h * h * 1.3), step * (.5 + d * .42), V.mul(k.far, .75 + d * .5), 1, 0, d, k.farLit); }
    this.beacons = Array.from({ length: k.lamps ? 46 : 0 }, () => [(q() - .5) * 260, 3.5 + q() * 3, -52 - q() * 90, q() * 6]); s.send();
  }

  // MARK: frame

  frame(now) {
    const gap = now - this.last, dt = clamp(gap / 1000, 0, .15); this.last = now; if (document.hidden || !this.cv.clientWidth || !this.apps.length || !this.label) return;
    // A graphics chip that cannot keep up gets an easier picture.
    if (document.hasFocus() && !this.calm && gap < 1000) { this.slow = lerp(this.slow, gap, .04); if (this.slow > 85 && this.r.level < 2) { this.r.level++; this.slow = 30; } }
    this.t += this.calm ? 0 : dt; const ease = k => this.calm ? 1 : 1 - Math.exp(-dt * k), k = ease(2.4), w = this.eye;
    for (const c of this.cores) c.now = lerp(c.now, c.load, k); this.gpu = lerp(this.gpu, this.gpuTo, k); this.cpu = this.cores.reduce((a, c) => a + c.now, 0) / this.cores.length;
    for (const q of "xyz") w[q] = lerp(w[q], w["t" + q], ease(5)); const want = this.camera(), e = ease(3.4); this.cam = this.cam ? { eye: V.mix(this.cam.eye, want.eye, e), at: V.mix(this.cam.at, want.at, e), fov: want.fov } : want;
    const { r } = this; r.live.clear(); r.logos = []; r.lights = []; this.drawParts(this.t); this.here = new Set(this.apps.map(a => a.id)); this.apps.forEach(a => this.drawApp(a, k)); this.drawTraffic(this.t); this.drawFans(this.t, dt); if (!this.look.lamps) r.lights = [];
    r.frame(this.cam, this.t, this.gpu); this.place();
  }

  camera() {
    const c = this.eye, asp = this.cv.clientWidth / this.cv.clientHeight, a = this.picked === "fan" && this.fans.length ? { x: 18.5, z: this.fans[0].z, fan: true } : this.apps.find(a => a.id === this.picked), wide = Math.max(1, 1.72 / asp), zoom = a ? a.yard ? .52 : a.fan ? .36 : .42 : 1 - c.z * .62;
    const x = a ? a.x : c.x * 34 * (.35 + c.z), z = a ? a.z : -c.y * 22 * (.35 + c.z), tilt = a ? a.fan ? .62 : .46 : .6 - c.z * .16, far = 124 * wide * zoom;
    return { eye: [x + (a ? 8 : c.x * 6), Math.sin(tilt) * far, z + Math.cos(tilt) * far - 4], at: [x, a ? a.yard ? 11 : a.fan ? 1 : 5 : 1, z - 5], fov: .5 };
  }

  drawApp(a, k) {
    const b = this.r.live, { look } = this, on = this.picked === a.id, off = a.g.paused, load = off ? 0 : Math.min(14, a.g.cpu * 14 / this.cores.length); a.cpu = lerp(a.cpu, load, k); a.top = 0; const c = off ? V.mix(a.rgb, look.dark, .6) : a.rgb, roof = off ? c : a.roof, glow = on ? .9 : .12;
    if (a.yard) for (const [i, l] of a.lots.entries()) {
      l.v = lerp(l.v, off ? 0 : clamp(a.g.workers[i] ?? 0), k); l.h = lerp(l.h, 29 * l.k * (.35 + .75 * l.v), k); const h = l.h, s = l.w, lit = off ? 0 : .25 + .6 * l.v, g = off ? .06 : .5 + 1.5 * l.v; a.top = Math.max(a.top, h);
      b.add(l.x, 0, l.z, s, h * .5, s, c, 1, on ? 1 : .35, i * .07, lit); b.add(l.x, h * .5, l.z, s * .78, h * .3, s * .78, c, 1, on ? 1 : .35, i * .11, lit); b.add(l.x, h * .8, l.z, s * .54, h * .2, s * .54, c, 1, on ? 1 : .35, i * .13, lit);
      b.add(l.x, h * .5 - .1, l.z, s * 1.04, .28, s * 1.04, hex("#FF8A3C"), 2, g); b.add(l.x, h * .8 - .1, l.z, s * .82, .24, s * .82, hex("#FF8A3C"), 2, g); b.add(l.x, h, l.z, .28, h * .14, .28, hex("#FF8A3C"), 2, g * 1.5);
    } else {
      const H = 3 + 6.4 * Math.sqrt(a.cpu), lit = off ? 0 : clamp(.16 + .4 * Math.sqrt(a.cpu), 0, .85);
      for (const [i, l] of a.lots.entries()) { l.h = lerp(l.h, i < a.want ? H * l.k : 0, k); const h = l.h; if (h < .15) continue; a.top = Math.max(a.top, h);
        if (h > 7 && l.t > .3) { b.add(l.x, 0, l.z, l.w, h * .64, l.d, c, 1, glow, l.s, lit); b.add(l.x, h * .64, l.z, l.w * .7, h * .36, l.d * .7, roof, 1, glow, l.s + .3, lit); if (l.k > .9) b.add(l.x, h, l.z, .16, h * .16, .16, roof); }
        else { b.add(l.x, 0, l.z, l.w, h, l.d, c, 1, glow, l.s, lit); if (l.t > .15) b.add(l.x + l.w * .14, h, l.z, l.w * .4, .55, l.d * .34, roof); } }
    }
    const s = a.yard ? 2.3 : Math.min(2, a.w * .2), z = a.z + a.d / 2 + .7, name = this.label.name(a.g), slot = this.r.slot(a.id, a.id === "rest" ? "+" : [...name][0].toUpperCase(), a.color, this.icons.get(a.g.icon), this.here);
    b.add(a.x, .7, z + s * .3, s * 2.2, s * .5, s * 1.5, look.stand); this.r.logos.push([a.x, 1.2 + s * .85, z + s * .5, s, 0, 0, 0, s * .62, -s * .78, slot, off ? look.logo * .35 : look.logo]); if (!off) this.r.lights.push([a.x, 3.2, z + 2.4, 9 + s * 2, ...V.mul(a.light, 1.5)]);
    if (a.yard && !off) this.r.lights.push([a.x, 30, a.z, 34, ...V.mul(ORANGE, 1.1)]);
    const edge = (color, g, m) => { for (const e of [-1, 1]) { b.add(a.x, .75, a.z + e * (a.d / 2 + m), a.w + m * 2, .18, .22, color, 2, g); if (on) b.add(a.x + e * (a.w / 2 + m), .75, a.z, .22, .18, a.d + m * 2, color, 2, g); } };
    if (on) edge(hex("#FFD9A0"), 1.7, .5); else if (a.g.gpu > .02 && !off) edge(YELLOW, clamp(a.g.gpu * 9, .3, 2), .1);
  }

  drawParts(t) {
    const b = this.r.live, li = this.r.lights, k = this.look, night = k.lamps, rows = Array.from({ length: 6 }, () => [0, 0, 0, 0]);
    // Data buses between the parts: contacts light up in waves.
    const wave = (i, sp, v) => night ? Math.pow(Math.max(0, Math.sin(i * .42 - t * sp)), 6) * (.4 + v * 2.2) + .12 : .9; for (let i = 0; i < 40; i++) for (const x of [-31, 31]) b.add(x, .1, -21 + i * 1.12, 2.4, .12, .4, night ? k.hot : hex("#C99A4B"), 2, wave(i, x < 0 ? 5 : 4, x < 0 ? this.cpu : this.gpu)); for (let i = 0; i < 90; i++) b.add(-54 + i * 1.21, .1, -24.6, .5, .12, 3, night ? hex("#6CCBE4") : hex("#C99A4B"), 2, wave(i, 3.4, .5));
    for (const q of this.tiles) { const v = this.cores[q.i].now, n = q.nx * q.nz, W = (q.w - .9) / q.nx, Z = (q.d - .7) / q.nz, row = rows[clamp((q.z + 21) / 7.4 | 0, 0, 5)]; row[3]++; q.c.forEach((c, i) => row[i] += c * v);
      for (let i = 0; i < n; i++) { const on = clamp(v * n - i), f = .75 + .25 * Math.sin(t * 5 + i * 2.1 + q.i * 3); b.add(q.x - (q.w - .9) / 2 + ((i / q.nz | 0) + .5) * W, 1.2, q.z - (q.d - .7) / 2 + (i % q.nz + .5) * Z, W * .82, .3 + on * 1.6, Z * .8, V.mix(k.cell, q.c, on), on > .4 ? 2 : 0, night ? .85 * f : .85); } }
    rows.forEach((v, i) => v[3] && li.push([-45.3, 6, -17 + i * 7.6, 19, ...V.mul(v.slice(0, 3), 1.7 / v[3])]));
    const pitch = 110 / this.banks, w = pitch * .79; for (let i = 0; i < this.banks; i++) { const v = clamp(this.share * this.banks - i), x = -55 + (i + .5) * pitch; b.add(x, .75, -33.5, w, .8 + v * 5, 11.4, V.mix(k.ram, k.ramOn, v), 3, .5, i * .13, v * (night ? .8 : .5)); if (night && v > .5) b.add(x, .75 + v * 5.8, -28, w, .14, .14, hex("#7AD6EE"), 2, 1.3); } for (const x of [-42, -14, 14]) if (this.share > (x + 42) / 110) li.push([x, 6, -25, 26, ...V.mul(BLUE, .7)]);
    const sum = [0, 0, 0, 0]; for (let i = 0; i < 40; i++) { const v = clamp(this.gpu * 2.1 * (Math.sin(i * 7.3 + t * 1.3) * .5 + .5) + this.gpu * .25); sum[i / 10 | 0] += v / 10; b.add(36.6 + (i % 5) * 4.2, .7, -18.4 + (i / 5 | 0) * 5.5, 3.5, .5 + v * 3, 4.7, V.mix(k.cell, YELLOW, v), v > .3 ? 2 : 0, .25 + v * .95); } sum.forEach((v, i) => v > .01 && li.push([45, 7, -15.6 + i * 11, 21, ...V.mul(YELLOW, v * 2.4)]));
  }

  /* The ring goes from green to red with the hottest sensor, and air rises faster the harder a fan blows. */
  drawFans(t, dt) {
    if (!this.fan) return; const b = this.r.live, night = this.look.lamps, heat = clamp(((this.fan.hot ?? 60) - 60) / 40), c = heat < .5 ? V.mix(GREEN, YELLOW, heat * 2) : V.mix(YELLOW, hex("#FF5A2C"), heat * 2 - 1), on = this.picked === "fan";
    this.fans.forEach((q, n) => {
      q.rpm = lerp(q.rpm, this.fan.rpm[n] ?? 0, this.calm ? 1 : 1 - Math.exp(-dt * 1.5)); const v = clamp(q.rpm / (this.fan.rpm_max || 6000)); if (!this.calm) q.spin = (q.spin + v * dt * 8.6) % (Math.PI * 2);
      for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2; b.add(q.x + Math.cos(a) * 4.55, 2.9, q.z + Math.sin(a) * 4.55, .62, .16, .62, c, 2, night ? (on ? 1.6 : .9) : .9); }
      for (let i = 0; i < 4; i++) { const a = q.spin - i * .07, s = 4.1, x = Math.cos(a) * s, z = Math.sin(a) * s; this.r.logos.push([q.x, 1.7 + i * .2, q.z, x, 0, z, z, 0, -x, 15, (night ? .22 : .5) + i * (night ? .13 : .25)]); }
      if (!this.calm) for (let i = 0; i < 10; i++) { const a = i * 2.4 + q.spin * .3, e = (t * (.25 + v * .8) + i / 10) % 1, w = 1.4 + (i % 3) * 1.1 + e; b.add(q.x + Math.cos(a) * w, 3.2 + e * 8, q.z + Math.sin(a) * w, .1, .5 + v * 1.6, .1, V.mix(c, [1, 1, 1], .5), 2, (night ? .9 : .7) * (1 - e) * v); }
      this.r.lights.push([q.x, 5, q.z, 15, ...V.mul(c, .9)]);
    });
  }

  /* Traffic grows with CPU use. White in front, red behind. */
  drawTraffic(t) {
    const b = this.r.live, k = this.look, night = k.lamps, white = hex("#FFF1D0"), red = hex("#FF3B22"), car = (x, z, dx, dz) => { b.add(x, .84, z, dx ? .8 : .42, .3, dz ? .8 : .42, k.car); if (!night) return; b.add(x + dx * .5, .9, z + dz * .5, dx ? .16 : .4, .16, dz ? .16 : .4, white, 2, 3); b.add(x - dx * .5, .9, z - dz * .5, dx ? .12 : .4, .14, dz ? .12 : .4, red, 2, 2.2); };
    const lane = (n, len, sp, f) => { const m = Math.round(n * (.2 + this.cpu)); for (let i = 0; i < m; i++) f((i / n * len / 1.2 + Math.sin(i * 9.1) * 2 + t * sp + len * 9) % len); };
    for (const [z, n] of [[1.2, 9], [12.6, 8]]) { lane(n, 56, 5, q => car(-28 + q, z + 1.1, 1, 0)); lane(n, 56, 4.4, q => car(28 - q, z - 1.1, -1, 0)); }
    for (const [z, n] of [[27.6, 17], [-44, 15]]) { lane(n, 122, 7.5, q => car(-61 + q, z + .9, 1, 0)); lane(n, 122, 6.6, q => car(61 - q, z - .9, -1, 0)); } for (const x of [-61, 61]) { lane(9, 71, 6.4, q => car(x - .9, -43.6 + q, 0, 1)); lane(9, 71, 7, q => car(x + .9, 27.4 - q, 0, -1)); }
    for (const x of AVENUES) { lane(13, 130, 8, q => car(x + .9, -50 - q, 0, -1)); lane(13, 130, 7, q => car(x - .9, -180 + q, 0, 1)); } for (const z of CROSS) { lane(26, 320, 8, q => car(-160 + q, z + .9, 1, 0)); lane(26, 320, 7, q => car(160 - q, z - .9, -1, 0)); }
    for (const [x, y, z, p] of this.beacons) b.add(x, y, z, .5, .5, .5, hex("#FF4A2E"), 2, 2.4 * Math.pow(.5 + .5 * Math.sin(t * 1.6 + p), 4) + .1);
  }

  // MARK: labels and readings laid over the picture

  move(e, x, y) { const v = `translate(${Math.round(x)}px,${Math.round(y)}px)`; if (e.at !== v) { e.at = v; e.style.transform = v; } }
  place() {
    const { r } = this, W = this.cv.clientWidth, H = this.cv.clientHeight, taken = []; let right = 14;
    for (const { e, p } of this.gauges) { const s = r.project(p), w = e.offsetWidth, h = e.offsetHeight; if (!s) continue; const last = e === this.gauges[2].e, x = Math.round(clamp(s[0] - w / 2, right, Math.max(right, last ? W - w - 14 : W - w - 14))), y = clamp(s[1] - h - 6, 12, Math.max(12, H * .42)); right = x + w + 8; this.move(e, x, y); taken.push([x, y, x + w, y + h]); }
    const put = (e, p, w) => {
      const x = p && p[0] - w / 2, y = p && p[1], q = p && [x - 3, y - 2, x + w + 3, y + 29], ok = p && q[0] > 0 && q[2] < W && q[1] > 0 && q[3] < H && !taken.some(o => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]);
      if (e.shown !== ok) { e.shown = ok; e.style.visibility = ok ? "visible" : "hidden"; } if (ok) { taken.push(q); this.move(e, x, y); }
    };
    const tag = id => { let e = this.tags.get(id); if (!e) { e = el("button", "tag"); e.append(el("span"), el("b")); e.onclick = () => this.onPick(id === this.picked ? null : id); this.box.append(e); this.tags.set(id, e); } e.classList.toggle("on", id === this.picked); return e; };
    const say = (e, name, v, title = name) => { const key = name + v; if (e.key !== key) { e.key = key; e.firstChild.textContent = name; e.title = title; e.lastChild.textContent = v; e.wide = e.offsetWidth; } };
    if (this.fans.length) { const e = tag("fan"), f = this.fan, rpm = Math.round(f.rpm.reduce((a, b) => a + b, 0) / f.rpm.length / 10) * 10; say(e, `${rpm.toLocaleString(lang)} rpm`, f.hot == null ? "" : `${Math.round(f.hot)}°C`, this.label.fan); put(e, r.project([18.5, 0, this.fans[0].z + 5.6]), e.wide); }
    for (const a of [...this.apps].sort((p, q) => (q.id === this.picked) - (p.id === this.picked) || q.g.cpu - p.g.cpu)) {
      const e = tag(a.id); say(e, this.label.short(a.g), a.g.paused ? this.label.paused : num(a.g.cpu), this.label.name(a.g)); put(e, r.project([a.x, 0, a.z + a.d / 2 + (a.yard ? 2.3 : Math.min(2, a.w * .2)) * 1.05 + .2]), e.wide);
    }
  }
  /* The view flies to the picked app, so its card keeps to the corner. */
  spot(id, w, h) { return [Math.min(16, this.cv.clientWidth - w - 8), Math.max(8, this.cv.clientHeight - h - 60)]; }

  // MARK: pointer

  input() {
    const c = this.cv, w = this.eye; let down = null, moved = 0; const at = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.addEventListener("pointerdown", e => { if (e.button) return; down = at(e); moved = 0; c.setPointerCapture(e.pointerId); this.tip(null); });
    c.addEventListener("pointermove", e => { const p = at(e); if (!down) return this.hover(p); const x = p[0] - down[0], y = p[1] - down[1]; moved += Math.abs(x) + Math.abs(y); down = p; if (moved < 5) return; if (this.picked) this.onPick(null); w.tx = clamp(w.tx - x / c.clientWidth * 2, -1, 1); w.ty = clamp(w.ty + y / c.clientHeight * 2, -1, 1); });
    c.addEventListener("pointerup", e => { if (!down) return; down = null; if (moved < 5) { const id = this.under(at(e)); this.onPick(id && id !== this.picked ? id : null); } }); c.addEventListener("pointercancel", () => { down = null; }); c.addEventListener("pointerleave", () => this.tip(null));
    c.addEventListener("wheel", e => { e.preventDefault(); w.tz = clamp(w.tz - e.deltaY * (e.deltaMode ? .03 : .0012), 0, 1); }, { passive: false }); c.addEventListener("dblclick", () => { w.tx = w.ty = w.tz = 0; });
  }
  ray([x, y]) { const { cam } = this, W = this.cv.clientWidth, H = this.cv.clientHeight, f = V.norm(V.sub(cam.at, cam.eye)), s = V.norm(V.cross(f, [0, 1, 0])), u = V.cross(s, f), t = Math.tan(cam.fov / 2); return V.add(f, V.add(V.mul(s, (x / W * 2 - 1) * t * W / H), V.mul(u, (1 - y / H * 2) * t))); }
  under(p) {
    if (!this.cam) return null; const d = this.ray(p), o = this.cam.eye; let best = null, near = 1e9;
    for (const a of this.apps) { const lo3 = [a.x - a.w / 2, 0, a.z - a.d / 2], hi3 = [a.x + a.w / 2, Math.max(2, a.top * .85), a.z + a.d / 2 + 3]; let lo = 0, hi = 1e9; for (let i = 0; i < 3; i++) { const m = (lo3[i] - o[i]) / d[i], n = (hi3[i] - o[i]) / d[i]; lo = Math.max(lo, Math.min(m, n)); hi = Math.min(hi, Math.max(m, n)); } if (lo < hi && lo < near) { near = lo; best = a.id; } }
    for (const q of this.fans) { const k = (2.5 - o[1]) / d[1]; if (Math.hypot(o[0] + d[0] * k - q.x, o[2] + d[2] * k - q.z) < 5.4) return "fan"; }
    return best;
  }
  hover(p) {
    if (!this.cam) return; const id = this.under(p); this.cv.style.cursor = id ? "pointer" : ""; if (id) return this.tip(null);
    const d = this.ray(p), k = (2 - this.cam.eye[1]) / d[1], x = this.cam.eye[0] + d[0] * k, z = this.cam.eye[2] + d[2] * k, t = this.tiles?.find(t => Math.abs(x - t.x) < t.w / 2 && Math.abs(z - t.z) < t.d / 2);
    this.tip(t ? this.label.core(t.i, this.cores[t.i]) : Math.abs(x) < 57 && z > -41 && z < -26 || !this.fans.length && x > 5 && x < 29 && z > 14 && z < 24 ? this.label.free : null, p);
  }
  tip(text, p) { const e = $("#tip", this.root); e.hidden = !text; if (!text) return; e.textContent = text; e.style.transform = `translate(${clamp(p[0] - e.offsetWidth / 2, 8, this.cv.clientWidth - e.offsetWidth - 8) | 0}px,${Math.max(8, p[1] - e.offsetHeight - 16) | 0}px)`; }
}
return Chip;
})();
