/* The Pneuma blog: menu, the ribbon, the plates, the contents list and the letters on the index. */
const $ = id => document.getElementById(id), CALM = matchMedia('(prefers-reduced-motion: reduce)').matches, INDEX = !!$('letters');
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

// ---------- menu on phones ----------
{
  const m = $('menu'), l = $('links'), set = o => { l.classList.toggle('open', o); m.setAttribute('aria-expanded', o); m.textContent = o ? 'Close' : 'Menu'; };
  m.addEventListener('click', () => set(!l.classList.contains('open'))); l.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && l.classList.contains('open')) { set(false); m.focus(); } });
}

// ---------- the ribbon: under Blog on the index; on a page being read it moves along the header's edge, like a bookmark ----------
(() => {
  const nav = document.getElementById('nav'), svg = document.getElementById('ribbon'), path = svg.firstElementChild, mark = nav.querySelector('.mark'), links = [...nav.querySelectorAll('.links a')];
  const calm = matchMedia('(prefers-reduced-motion: reduce)'), on = INDEX ? nav.querySelector('[aria-current]') : null;
  let x = null, vx = 0, s = 0, vs = 0, l = 0, vl = 0, goal = 0, long = 30, point = null, raf = 0, last = 0, sy = scrollY;
  const mid = e => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
  const aim = () => {
    const h = document.documentElement.scrollHeight - innerHeight, art = document.querySelector('.prose');
    if (innerWidth < 901 || !on) { // on a page being read it is a bookmark: how far along the edge is how far through
      const a = mid(mark), b = innerWidth - a, end = art ? art.getBoundingClientRect().bottom + scrollY - innerHeight : h; long = 22;
      goal = point && innerWidth > 900 ? mid(point) : a + (b - a) * Math.min(1, Math.max(0, scrollY / Math.max(1, end)));
    } else { goal = mid(point || on); long = point ? 36 : 30; }
    nav.classList.toggle('deep', [...document.querySelectorAll('.next, footer')].some(e => { const r = e.getBoundingClientRect(); return r.top <= 88 && r.bottom > 88; }));
  };
  const draw = () => {
    const w = 6.5, L = Math.max(0, 9 + l), b = x + s, k = s * .12, p = (a, c) => a.toFixed(1) + ' ' + c.toFixed(1);
    path.setAttribute('d', `M${p(x - w, 0)}Q${p(x - w, L * .55)} ${p(b - w, L + k)}L${p(b - s * .16, L - 6.5)}L${p(b + w, L - k)}Q${p(x + w, L * .55)} ${p(x + w, 0)}Z`);
  };
  const step = t => {
    const d = Math.min(.032, (t - last) / 1000 || .016); last = t;
    for (let i = 0; i < 2; i++) { const h = d / 2, ax = (goal - x) * 130 - vx * 19; vx += ax * h; x += vx * h; vs += (-s * 150 - vs * 6.5 - ax * .16) * h; s += vs * h; s = Math.max(-26, Math.min(26, s)); vl += ((long - l) * 170 - vl * 13) * h; l += vl * h; }
    draw(); const live = Math.abs(goal - x) + Math.abs(vx) * .05 + Math.abs(s) + Math.abs(vs) * .05 + Math.abs(long - l) + Math.abs(vl) * .05 > .12;
    raf = live ? requestAnimationFrame(step) : 0;
  };
  const go = () => { aim(); if (x === null) x = goal; if (calm.matches) { x = goal; s = 0; l = long; return draw(); } if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };
  addEventListener('scroll', () => { const d = scrollY - sy; sy = scrollY; vl -= Math.max(-60, Math.min(60, d)) * 1.6; go(); }, { passive: true });
  addEventListener('resize', () => { x = null; go(); });
  for (const a of links) { a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { point = a; go(); } }); a.addEventListener('focus', () => { if (a.matches(':focus-visible')) { point = a; go(); } }); a.addEventListener('blur', () => { point = null; go(); }); }
  nav.querySelector('.links').addEventListener('pointerleave', () => { point = null; go(); });
  setTimeout(go, 700); document.fonts && document.fonts.ready.then(() => x !== null && go());
})();

// ---------- plates: play once when they come into view, and again when pointed at ----------
if (!CALM) {
  const play = p => { p.classList.remove('go'); clearTimeout(p.t); p.t = setTimeout(() => { void p.offsetWidth; p.classList.add('go'); }, 380); };
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); play(e.target); } }), { threshold: .5 });
  document.querySelectorAll('.plate').forEach(p => { p.classList.remove('go'); io.observe(p); const a = p.closest('a'); if (a) a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && p.classList.contains('go')) play(p); }); });
}

// ---------- contents list: marks the section being read ----------
{
  const links = [...document.querySelectorAll('.toc ol a')], heads = links.map(a => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  const mark = () => { let n = -1; heads.forEach((h, i) => { if (h && h.getBoundingClientRect().top < innerHeight * .35) n = i; }); links.forEach((a, i) => a.classList.toggle('on', i === n)); };
  if (links.length) { addEventListener('scroll', mark, { passive: true }); mark(); }
}

// ---------- the letters from the landing page: they drift under the title, then settle into lines of writing as you scroll ----------
function Breath(cv) {
  const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false }); if (!gl) return null;
  const small = innerWidth < 901, N = small ? 4600 : 9500, C = 8;
  const VS = `attribute vec4 r;attribute float g;attribute vec2 a;attribute vec2 b;uniform vec2 R;uniform float T,K,sa,sb,D,za,zb,off;uniform vec3 M;uniform vec4 Q;uniform float dim,soft,mode;uniform vec4 Z;varying float vg,vr,va;
    vec3 stream(vec4 r){float u=fract(r.x+T*.011*(.55+.9*r.y));float w=(r.z+r.w-1.);float big=step(.985,r.y);
      float x=(u*1.36-.18)*R.x;float e=smoothstep(0.,1.,u);float y=R.y*(.36+.56*pow(sin(3.14159*clamp(u,0.,1.)),.8)-.06*e)+sin(u*7.-T*.22+r.w*.7)*R.y*.075+sin(u*17.+T*.31+r.z*6.)*R.y*.018;
      float sp=R.y*(.24-.09*sin(3.14159*clamp(u,0.,1.)));y+=w*sp;x+=sin(r.w*40.+T*.3)*R.x*.012;
      float s=mix(12.,25.,r.y*r.y)+big*46.;return vec3(x,y,s);}
    void main(){float k=clamp(K*1.55-r.z*.55,0.,1.);k=k*k*(3.-2.*k);vec3 s=stream(r);float q0=step(.4,r.y)*(1.25+.55*r.w);
      vec3 A=mix(s,vec3(a,za*q0),sa),B=mix(s,vec3(b,zb*q0),sb);vec3 p=mix(A,B,k);
      float m=sin(k*3.14159);vec2 ce=Z.xy+Z.zw*.5;
      if(mode<.5){p.x+=m*(r.w-.42)*R.x*.34;p.y+=m*sin(r.x*31.)*.16*R.y;}
      else if(mode<1.5){p.x-=m*(.25+.5*r.w)*R.x*.42;p.y+=m*sin(r.x*9.+k*5.)*Z.w*.34;}
      else if(mode<2.5){vec2 v=p.xy-ce;float an=m*(2.2+2.*r.w);float cs=cos(an),sn=sin(an);v=mat2(cs,sn,-sn,cs)*v*(1.+m*.28);v.y*=1.-m*.35;p.xy=ce+v;}
      else {vec2 v=normalize(vec2(r.x-.5,r.y-.5)+.001);p.xy=mix(p.xy,ce+v*vec2(Z.z*.5,Z.w*.42)*(.25+.75*r.w),m*.85);}
      p.z+=m*5.;
      float h=mix(sa,sb,k);p.xy+=vec2(sin(T*.9+r.x*50.),cos(T*.8+r.y*50.))*.9*h;p.xy+=(p.xy-ce)*h*(1.-m)*.012*sin(T*1.1);
      vec2 d=p.xy-M.xy;float l=length(d);float q=smoothstep(M.z,0.,l);p.xy+=normalize(d+.001)*q*q*M.z*.55;p.y+=off;
      gl_Position=vec4(p.x/R.x*2.-1.,1.-p.y/R.y*2.,0.,1.);gl_PointSize=p.z*D;vg=g;vr=(r.w-.5)*mix(1.5,.5,h)+(1.-h)*(sin(T*.4+r.x*20.)*.35-.35)+m*(r.y-.5)*5.;
      vec2 c=clamp(p.xy,Q.xy,Q.zw);float o=smoothstep(2.,soft,length(p.xy-c)+(r.w-.5)*soft*.5);va=mix(mix(.5+.5*r.w,.16,step(.985,r.y))*dim,1.,h)*o;}`;
  const FS = `precision mediump float;uniform sampler2D X;uniform vec3 col;uniform float al;varying float vg,vr,va;
    void main(){vec2 q=gl_PointCoord-.5;float c=cos(vr),s=sin(vr);q=mat2(c,-s,s,c)*q*1.35;if(abs(q.x)>.5||abs(q.y)>.5)discard;q+=.5;vec2 cell=vec2(mod(vg,${C}.),floor(vg/${C}.));
      float t=texture2D(X,(cell+q)/${C}.).a;t=pow(t,.62)*va*al;gl_FragColor=vec4(col*t,t);}`;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }, P = gl.createProgram();
  gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P); gl.useProgram(P); const U = {}; for (const n of ['R', 'T', 'K', 'sa', 'sb', 'D', 'za', 'zb', 'M', 'off', 'col', 'al', 'X', 'Q', 'dim', 'soft', 'mode', 'Z']) U[n] = gl.getUniformLocation(P, n);
  const buf = (name, size, data) => { const b = gl.createBuffer(), l = gl.getAttribLocation(P, name); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); return b; };
  let sd = 9; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, r4 = new Float32Array(N * 4).map(rnd); buf('r', 4, r4); buf('g', 1, new Float32Array(N).map(() => Math.floor(rnd() * C * C))); const ba = buf('a', 2, new Float32Array(N * 2)), bb = buf('b', 2, new Float32Array(N * 2));
  // the letters, in the page's own typeface, roughly as often as scripture uses them
  const at = document.createElement('canvas'); at.width = at.height = 1024; const g = at.getContext('2d'), Z = 1024 / C, L = 'eeeeetttaaaoooohhhnnnsssiiirrddllluummwwyyffggbbckpvATGLIJPSαγπη'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
  for (let i = 0; i < C * C; i++) { const c = L[i % L.length]; g.font = `${i % 3 ? '' : 'italic '}700 ${Z * .8}px 'Marcellus', Georgia, serif`; g.fillText(c, (i % C + .5) * Z, (Math.floor(i / C) + .7) * Z); }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, at); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let W = 1, H = 1, D = 1, shapes = [], pair = ''; const order = Array.from({ length: N }, (_, i) => i); for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  function fill(paint) { // spread every letter evenly over whatever is painted
    const s = Math.min(1, 1100 / W), c = document.createElement('canvas'); c.width = W * s; c.height = H * s; const q = c.getContext('2d', { willReadFrequently: true }); q.scale(s, s); q.fillStyle = '#000'; paint(q); const d = q.getImageData(0, 0, c.width, c.height).data, on = []; for (let i = 3, n = 0; i < d.length; i += 4, n++) if (d[i] > 120) on.push(n);
    const out = new Float32Array(N * 2); if (on.length) for (let i = 0; i < N; i++) { const n = on[Math.min(on.length - 1, Math.floor((i + rnd()) * on.length / N))], o = order[i]; out[o * 2] = (n % c.width + rnd()) / s; out[o * 2 + 1] = (Math.floor(n / c.width) + rnd()) / s; } return { p: out, z: Math.sqrt(on.length / s / s / N) * 2.5 };
  }
  return {
    size(w, h, list) { W = w; H = h; D = Math.min(devicePixelRatio || 1, small ? 2 : 1.75); cv.width = w * D; cv.height = h * D; gl.viewport(0, 0, cv.width, cv.height); shapes = list.map(f => f ? fill(q => f(q, w, h)) : null); pair = ''; },
    draw(i, j, k, t, m, o = {}) { const A = shapes[i], B = shapes[j], id = i + '-' + j; if (id !== pair) { pair = id; const e = new Float32Array(N * 2); gl.bindBuffer(gl.ARRAY_BUFFER, ba); gl.bufferData(gl.ARRAY_BUFFER, A ? A.p : e, gl.DYNAMIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, bb); gl.bufferData(gl.ARRAY_BUFFER, B ? B.p : e, gl.DYNAMIC_DRAW); }
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform2f(U.R, W, H); gl.uniform1f(U.T, t); gl.uniform1f(U.K, k); gl.uniform1f(U.sa, A ? 1 : 0); gl.uniform1f(U.sb, B ? 1 : 0); gl.uniform1f(U.za, A ? A.z : 1); gl.uniform1f(U.zb, B ? B.z : 1); gl.uniform1f(U.D, D); gl.uniform3f(U.M, m[0], m[1], m[2]); gl.uniform1f(U.off, o.off || 0); gl.uniform1f(U.al, o.al ?? 1); gl.uniform1f(U.dim, small ? .85 : 1); gl.uniform1f(U.soft, o.soft || (small ? 40 : 120)); gl.uniform1f(U.mode, o.mode || 0); const z = o.zone || [0, 0, W, H]; gl.uniform4f(U.Z, z[0], z[1], z[2], z[3]); const Q = o.keep || [-999, -999, -998, -998]; gl.uniform4f(U.Q, Q[0], Q[1], Q[2], Q[3]); gl.uniform3f(U.col, 10 / 255, 110 / 255, 189 / 255); gl.drawArrays(gl.POINTS, 0, N); },
  };
}

if (INDEX) (async () => {
  let cv = $('letters'); const hero = cv.parentElement; let L = null, raf = 0, last = 0, T = 0, W = 0, H = 0, mx = -999, my = -999, px = -999, py = -999, cur = 0;
  try { await Promise.race([Promise.all([document.fonts.load("700 90px 'Marcellus'"), document.fonts.load("italic 700 90px 'Marcellus'")]), new Promise(r => setTimeout(r, 2500))]); L = Breath(cv); } catch (e) { console.warn('Letters without WebGL:', e.message); }
  // no WebGL, or it is lost while the page is open: the same letters on a plain canvas
  const plain = async () => { L = null; const c = cv.cloneNode(); cv.replaceWith(c); cv = c; try { L = (await import('./breath2d.js')).Breath2D(cv); } catch (e) { console.warn('Letters unavailable:', e.message); } };
  if (L) cv.addEventListener('webglcontextlost', async () => { await plain(); if (L) { W = H = 0; size(); } }, { once: true }); else await plain();
  if (!L) return;
  const area = () => { const f = hero.querySelector('.feed'), top = f.offsetTop + f.offsetHeight + 46, w = Math.min(W - 40, 1180); return [(W - w) / 2, top, w, H - top - 34]; };
  // lines of writing: words of different lengths, set in rows
  const lines = q => { const [x, y, w, h] = area(), n = innerWidth < 901 ? 5 : 6, lh = h / n; let s = 7; const r = () => (s = s * 16807 % 2147483647) / 2147483647; for (let i = 0; i < n; i++) { const end = i === n - 1 ? w * .56 : w * (.93 + r() * .07); let p = 0; while (p < end) { const l = Math.min(end - p, lh * (.7 + r() * 2.6)); q.fillRect(x + p, y + i * lh + lh * .24, l, lh * .36); p += l + lh * .36; } } };
  const size = () => { const r = hero.getBoundingClientRect(); if (r.width === W && r.height === H) return go(); W = r.width; H = r.height; if (L) L.size(W, H, [null, lines]); go(); };
  const keep = () => { const a = hero.querySelector('h1'), b = hero.querySelector('.feed'), w = innerWidth < 901 ? W * .5 : Math.min(W * .33, a.offsetHeight * 2.2); return [W / 2 - w, a.offsetTop, W / 2 + w, b.offsetTop + b.offsetHeight + 8]; };
  const frame = now => { raf = 0; const dt = Math.min(.05, (now - last) / 1000 || .016), k = clamp((scrollY - 20) / (H * .5)); last = now; if (!CALM) T += dt; cur += (k - cur) * (CALM ? 1 : Math.min(1, dt * 6)); if (Math.abs(k - cur) < .0004) cur = k; px += (mx - px) * Math.min(1, dt * 10); py += (my - py) * Math.min(1, dt * 10);
    const r = hero.getBoundingClientRect(); if (L && r.bottom > 0) { L.draw(0, 1, cur, T, [px, py - r.top, innerWidth < 901 ? 0 : 120], { keep: keep(), soft: 0, mode: 0 }); if (!CALM && !document.hidden || cur !== k) go(); } };
  const go = () => { if (!raf) raf = requestAnimationFrame(frame); };
  addEventListener('scroll', go, { passive: true }); addEventListener('resize', size); document.addEventListener('visibilitychange', go); if (matchMedia('(hover: hover)').matches && !CALM) addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; }, { passive: true });
  size();
})();
