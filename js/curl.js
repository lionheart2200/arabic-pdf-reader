// انثناء الورقة: شبكة WebGL تلتف حول أسطوانة تتبع الإصبع
// الإحداثيات: كعب الكتاب عند x=0، والورقة مسطحة يسارًا في [-w,0] ثم تنقلب يمينًا إلى [0,w]
const COMMON = `
precision highp float;
uniform vec2 uSize;   // عرض الورقة وارتفاعها
uniform vec2 uN;      // اتجاه الطي
uniform float uC;     // موضع خط الطي على محور x
uniform float uR;     // نصف قطر الأسطوانة
uniform float uM;     // 1 تقليب نحو اليمين، -1 معكوس نحو اليسار
const float PI = 3.14159265;
float dist(vec2 p){ return -dot(p - vec2(uC, uSize.y*.5), uN); }`;
const VS = `${COMMON}
attribute vec2 aP; uniform vec2 uView; uniform vec2 uOrg; varying vec2 vP;
void main(){
  vec2 p = vec2((aP.x-1.)*uSize.x, aP.y*uSize.y); vP = p;
  float d = dist(p), z = 0.; vec2 q = p;
  if(d > 0.){
    vec2 foot = p + uN*d;
    if(d < PI*uR){ q = foot - uN*uR*sin(d/uR); z = uR*(1.-cos(d/uR)); }
    else { q = foot + uN*(d-PI*uR); z = 2.*uR; }
  }
  q.x *= uM;
  vec2 s = (q + uOrg)/uView*2.-1.;
  gl_Position = vec4(s.x, -s.y, -z/uView.x, 1.);
}`;
const FS = `${COMMON}
varying vec2 vP; uniform sampler2D uF, uB; uniform float uBlank; uniform vec3 uPaper;
void main(){
  float d = dist(vP), a = clamp(d/max(uR,.001), 0., PI);
  vec2 t = vec2(vP.x/uSize.x+1., vP.y/uSize.y);
  if(uM < 0.) t.x = 1.-t.x;
  vec3 c;
  if(a < PI*.5){ c = texture2D(uF, t).rgb * (1.-.42*pow(sin(a),2.)); }
  else {
    c = uBlank > .5 ? mix(uPaper, texture2D(uF, t).rgb, .07) : texture2D(uB, vec2(1.-t.x, t.y)).rgb;
    float s = sin(a);                         // إضاءة خفيفة على ظهر الورقة قرب الطية
    c *= 1. - .30*s*s; c += .05*smoothstep(.0,1.,s)*(1.-s);
  }
  gl_FragColor = vec4(c, 1.);
}`;
const SVS = `attribute vec2 aP; void main(){ gl_Position = vec4(aP*2.-1., .9, 1.); }`;
const SFS = `${COMMON}
uniform vec2 uView, uOrg; uniform float uDpr, uPower, uSingle;
float box(vec2 p){ vec2 c=vec2(-uSize.x*.5,uSize.y*.5); vec2 d=abs(p-c)-uSize*.5; return length(max(d,0.))+min(max(d.x,d.y),0.); }
void main(){
  vec2 f = gl_FragCoord.xy/uDpr; vec2 p = vec2(f.x, uView.y-f.y) - uOrg; p.x *= uM;
  if(p.y<0.||p.y>uSize.y||p.x<-uSize.x||p.x>uSize.x*(1.-uSingle)) discard;
  float s = -dist(p), a = 0.;
  float o = -s - uR;                          // ظل على الصفحة المكشوفة يسار الطية
  if(o > 0.) a = .30*exp(-o/(uR*.7+4.));
  vec2 q = p - uN*(2.*s + PI*uR);             // أصل النقطة في الجزء المنقلب
  if(s > -uR) a = max(a, .30*exp(-max(box(q),0.)/(uR*.7+3.)));
  gl_FragColor = vec4(0.,0.,0., a*uPower);
}`;

export class Curl {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    this.ok = !!gl;
    if (!gl) return;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.ok = false; });
    canvas.addEventListener('webglcontextrestored', () => { this.init(); this.ok = true; });
    this.init();
  }
  init() {
    const gl = this.gl;
    const prog = (v, f) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
        const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
        gl.attachShader(p, sh);
      }
      gl.bindAttribLocation(p, 0, 'aP'); gl.linkProgram(p);
      const u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
        const nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm);
      }
      return { p, u };
    };
    this.sheet = prog(VS, FS); this.shadow = prog(SVS, SFS);
    const NX = 120, NY = 24, v = [], ix = [];
    for (let y = 0; y <= NY; y++) for (let x = 0; x <= NX; x++) v.push(x / NX, y / NY);
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
      const a = y * (NX + 1) + x, b = a + NX + 1; ix.push(a, b, a + 1, a + 1, b, b + 1);
    }
    this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    this.ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
    this.n = ix.length;
    this.qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.tex = new Map();
  }
  // نسيج لكل صفحة مع ذاكرة صغيرة؛ الرفع المسبق يمنع التقطّع عند بدء التقليب
  texture(src, ver) {
    const gl = this.gl;
    let t = this.tex.get(src);
    if (!t) {
      if (this.tex.size >= 4) { const [k, o] = this.tex.entries().next().value; gl.deleteTexture(o.t); this.tex.delete(k); }
      t = { t: gl.createTexture(), ver: -1 };
    } else this.tex.delete(src);
    this.tex.set(src, t);
    if (t.ver !== ver) {
      gl.bindTexture(gl.TEXTURE_2D, t.t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      t.ver = ver;
    }
    return t.t;
  }
  resize(w, h, dpr) {
    this.vw = w; this.vh = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
  }
  // t: من 0 (يسارًا) إلى 1 (يمينًا) ، tilt: ميل الطية حسب موضع الإصبع
  draw(o) {
    if (!this.ok) return;
    const gl = this.gl, { w, h, x, y, t, tilt, front, back, single, paper, mirror } = o;
    const r = Math.max(.01, w * .11 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t))), .6));
    const c = ((2 * t - 2) * w + Math.PI * r) / 2;
    const lim = Math.atan(2 * Math.max(0, -c) / h) * .9;
    const th = Math.max(-lim, Math.min(lim, tilt * Math.min(1, t * 5)));
    const n = [Math.cos(th), Math.sin(th)];
    const F = this.texture(front.src, front.ver), B = back ? this.texture(back.src, back.ver) : F;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const set = ({ p, u }) => {
      gl.useProgram(p);
      gl.uniform2f(u.uSize, w, h); gl.uniform2f(u.uN, ...n); gl.uniform1f(u.uC, c); gl.uniform1f(u.uR, r); gl.uniform1f(u.uM, mirror ? -1 : 1);
      gl.uniform2f(u.uView, this.vw, this.vh); gl.uniform2f(u.uOrg, x, y);
      return u;
    };
    gl.disable(gl.DEPTH_TEST);
    let u = set(this.shadow);
    gl.uniform1f(u.uDpr, this.canvas.width / this.vw); gl.uniform1f(u.uSingle, single ? 1 : 0);
    gl.uniform1f(u.uPower, Math.min(1, Math.min(t, 1 - t) * 10));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.qb); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);
    u = set(this.sheet);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, B);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, F);
    gl.uniform1i(u.uF, 0); gl.uniform1i(u.uB, 1);
    gl.uniform1f(u.uBlank, back ? 0 : 1); gl.uniform3f(u.uPaper, ...paper);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ib);
    gl.drawElements(gl.TRIANGLES, this.n, gl.UNSIGNED_SHORT, 0);
  }
  clear() { const gl = this.gl; if (this.ok) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); } }
}
