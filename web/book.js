/* Chronos course book: the student's home.
 *
 * A book on a desk that opens, riffles while the course's chapters are being
 * written, and turns pages between the contents and each chapter. The pages
 * themselves are ordinary DOM ("faces") built by student.html; this file only
 * decides where they are drawn and animates them.
 *
 * Two renderers share one interface:
 *   GlRenderer  WebGL + HTML-in-Canvas: faces are `drawable` children of a
 *               <canvas content="drawable">, uploaded as textures with
 *               texElementSubImage2D, and made clickable at rest with
 *               updateElementGeometry. Pages curl as they turn.
 *   CssRenderer CSS 3D transforms, for browsers without HTML-in-Canvas.
 * Every input on a face is a real element in both, so it behaves the same.
 *
 *   const book = ChronosBook.create(stageEl, { onLayout });
 *   book.closed(cover, endpaper)          // closed on the desk
 *   await book.open(rightFace, {quick})   // cover opens onto rightFace
 *   await book.riffle(untilPromise)       // short fan of pages, then rest
 *   await book.turn(+1|-1, left, right)   // page turn to a new spread
 *   book.show(left, right)                // no animation
 */
(function () {
  "use strict";

  const PI = Math.PI;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, t) => { t = clamp((t - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeInOut = t => 0.5 - 0.5 * Math.cos(PI * clamp(t, 0, 1));
  const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const lerp = (a, b, t) => a + (b - a) * t;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches
    || document.documentElement.dataset.motion === "reduce";

  // Spine angle lags, the outer edge leads: the page lifts from its edge and
  // lands spine-first, which is what makes it read as paper and not a board.
  function leafAngles(t) {
    const k = easeInOut(t);
    return { s: PI * smooth(0.12, 1, k), e: PI * smooth(0, 0.86, k) };
  }

  function supportsHtmlInCanvas() {
    try {
      return "requestPaint" in HTMLCanvasElement.prototype
        && "updateElementGeometry" in HTMLCanvasElement.prototype
        && "getElementImageDefaultSize" in HTMLCanvasElement.prototype
        && typeof WebGL2RenderingContext !== "undefined"
        && "texElementSubImage2D" in WebGL2RenderingContext.prototype;
    } catch (e) { return false; }
  }

  // WebGL on a software rasterizer (a blocklisted GPU, a VM, remote desktop) can't
  // hold the frame rate for full-page textures; the CSS renderer composites better there.
  let softwareGlCache = null;
  function softwareGl() {
    if (softwareGlCache !== null) return softwareGlCache;
    softwareGlCache = false;
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return (softwareGlCache = true);
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      softwareGlCache = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
    } catch (e) { softwareGlCache = true; }
    return softwareGlCache;
  }

  // Runs fn(t) every frame for `ms`, t in 0..1. Resolves when done.
  function tween(ms, fn) {
    if (reduceMotion() || ms <= 0) { fn(1); return Promise.resolve(); }
    return new Promise(resolve => {
      const t0 = performance.now();
      const tick = now => {
        const t = clamp((now - t0) / ms, 0, 1);
        fn(t);
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  // Only touch attributes that change: in the canvas any DOM change is a repaint.
  function hideFace(face) {
    if (!face.hasAttribute("inert")) face.setAttribute("inert", "");
    if (face.getAttribute("aria-hidden") !== "true") face.setAttribute("aria-hidden", "true");
  }
  function liveFace(face) {
    if (face.hasAttribute("inert")) face.removeAttribute("inert");
    if (face.hasAttribute("aria-hidden")) face.removeAttribute("aria-hidden");
  }

  /* ------------------------------------------------------------------ */
  /* Book controller                                                     */
  /* ------------------------------------------------------------------ */

  class Book {
    constructor(stage, opts) {
      this.stage = stage;
      this.opts = opts || {};
      this.queue = Promise.resolve();
      this.busy = 0;
      this.left = null;
      this.right = null;
      this.isClosed = false;
      this.single = false;
      this.layout(true);
      let renderer = null;
      const want = this.opts.renderer || (supportsHtmlInCanvas() && !softwareGl() ? "gl" : "css");
      if (want === "gl") {
        try { renderer = new GlRenderer(this); }
        catch (e) { console.warn("Course book: WebGL renderer unavailable, using CSS.", e); renderer = null; }
      }
      this.r = renderer || new CssRenderer(this);
      this.kind = this.r.kind;
      stage.dataset.renderer = this.kind;
      this.ro = new ResizeObserver(() => this.relayout());
      this.ro.observe(stage);
    }

    // Page size follows the stage: a two-page spread where it fits, one page
    // (notebook style) on narrow screens.
    layout(initial) {
      const w = this.stage.clientWidth, h = this.stage.clientHeight;
      const single = w < 760;
      const margin = single ? 14 : 44;
      const bpad = single ? 6 : 12;
      let pw, ph;
      if (single) {
        pw = Math.max(260, w - 2 * margin - bpad);
        ph = Math.max(360, h - 2 * margin - bpad);
        pw = Math.min(pw, 620);
      } else {
        ph = Math.min(h - 2 * margin - 2 * bpad, 820);
        pw = Math.round(ph * 0.74);
        const maxPw = (w - 2 * margin - 2 * bpad) / 2;
        if (pw > maxPw) { pw = Math.floor(maxPw); }
        ph = Math.max(380, ph);
      }
      pw = Math.round(pw); ph = Math.round(ph);
      const changed = pw !== this.pw || ph !== this.ph || single !== this.single || bpad !== this.bpad;
      Object.assign(this, { pw, ph, bpad, single });
      const st = this.stage.style;
      st.setProperty("--pw", pw + "px");
      st.setProperty("--ph", ph + "px");
      st.setProperty("--bpad", bpad + "px");
      this.stage.classList.toggle("bk-single", single);
      if (changed && !initial && this.opts.onLayout) this.opts.onLayout(this);
      return changed;
    }

    relayout() {
      const changed = this.layout(false);
      if (this.r) this.r.resize(changed);
    }

    // Serializes animations so two quick clicks never interleave.
    run(fn) {
      this.busy++;
      this.stage.dataset.busy = "1";
      const p = this.queue.then(fn).catch(e => console.error("Course book:", e))
        .finally(() => { if (--this.busy === 0) delete this.stage.dataset.busy; });
      this.queue = p;
      return p;
    }

    fallback(renderer, reason) {
      if (this.r !== renderer || this.destroyed) return;
      console.warn("Course book: switching to CSS.", reason);
      renderer.destroy();
      this.r = new CssRenderer(this);
      this.stage.dataset.renderer = this.kind = this.r.kind;
      if (this.isClosed) this.r.setClosed(this.cover, this.endpaper);
      else this.r.show(this.left, this.right);
    }

    closed(cover, endpaper) {
      return this.run(async () => {
        this.isClosed = true;
        this.cover = cover; this.endpaper = endpaper;
        await this.r.setClosed(cover, endpaper);
      });
    }

    open(right, opts = {}) {
      return this.run(async () => {
        this.isClosed = false;
        this.left = this.single ? null : this.endpaper;
        this.right = right;
        await this.r.open(right, !!opts.quick);
      });
    }

    riffle(until) {
      return this.run(async () => {
        // Give a fast response a chance to skip the search entirely. Accelerate
        // through the middle sheets, then let the final page settle in place.
        const settled = Promise.resolve(until).then(() => true, () => true);
        const turns = [];
        for (const [pause, duration] of [[160, 610], [270, 470], [155, 450], [195, 650]]) {
          if (reduceMotion() || this.destroyed || await Promise.race([settled, wait(pause)])) break;
          if (this.destroyed) break;
          this.left = null;
          turns.push(this.r.flipBlank(duration, turns.length === 0));
        }
        await Promise.all(turns);
        await until;
      });
    }

    turn(dir, left, right) {
      return this.run(async () => {
        if (this.single) left = null;
        const oldL = this.left, oldR = this.right;
        this.left = left; this.right = right;
        await this.r.turn(dir, oldL, oldR, left, right);
      });
    }

    show(left, right) {
      return this.run(async () => {
        if (this.single) left = null;
        this.left = left; this.right = right; this.isClosed = false;
        await this.r.show(left, right);
      });
    }

    // A face's content changed in a way the renderer can't see (GL only needs a repaint).
    touch() { if (this.r.touch) this.r.touch(); }

    destroy() { this.destroyed = true; this.ro.disconnect(); this.r.destroy(); }
  }

  /* ------------------------------------------------------------------ */
  /* CSS 3D renderer                                                    */
  /* ------------------------------------------------------------------ */

  function div(cls, parent) {
    const d = document.createElement("div");
    d.className = cls;
    if (parent) parent.appendChild(d);
    return d;
  }

  class CssRenderer {
    constructor(book) {
      this.kind = "css";
      this.book = book;
      const root = this.root = div("bk-css");
      // Faces not on show wait here, laid out at page size so they are ready to turn.
      this.hold = div("bk-hold", root);
      this.hold.setAttribute("aria-hidden", "true");
      this.shadow = div("bk-shadow", root);
      const bookEl = this.bookEl = div("bk-book", root);
      this.boardL = div("bk-board bk-board-l", bookEl);
      this.boardR = div("bk-board bk-board-r", bookEl);
      this.blockL = div("bk-block bk-block-l", bookEl);
      this.blockR = div("bk-block bk-block-r", bookEl);
      this.slotL = div("bk-slot bk-slot-l", bookEl);
      this.slotR = div("bk-slot bk-slot-r", bookEl);
      for (const s of [this.slotL, this.slotR]) {
        s.appendChild(this.makeFaceBox());
        div("bk-gutter", s);
        div("bk-shade", s);
      }
      this.leaves = div("bk-leaves", bookEl);
      book.stage.appendChild(root);
      this.pose(0);
    }

    makeFaceBox() { return div("bk-facebox"); }

    place(slot, face) {
      const box = slot.querySelector(".bk-facebox");
      const cur = box.firstElementChild;
      if (cur === face) { if (face) liveFace(face); return; }
      if (cur) { hideFace(cur); this.hold.appendChild(cur); }
      if (face) { liveFace(face); box.appendChild(face); }
      slot.classList.toggle("bk-empty", !face);
    }

    stash(face) { if (face && face.parentNode !== this.hold) { hideFace(face); this.hold.appendChild(face); } }

    // p: 0 open and flat, 1 closed and lying on the desk.
    pose(p) {
      const b = this.book, k = p;
      const tx = b.single ? -b.pw / 2 : lerp(0, -b.pw / 2, k);
      const tilt = lerp(0, 46, k), spin = lerp(0, -7, k), sc = lerp(1, 0.78, k), ty = lerp(0, 28, k);
      this.bookEl.style.transform =
        `translate3d(${tx}px,${ty}px,0) rotateX(${tilt}deg) rotateZ(${spin}deg) scale(${sc})`;
      // The shadow follows the book's footprint: centred under a closed book, which
      // in a spread is half the width of the open one.
      const sx = b.single ? lerp(1, 0.85, k) : lerp(1, 0.5, k);
      this.shadow.style.transform = `translate3d(${(b.single ? tx : 0) - 16 * k}px,${ty + 10 * k}px,0) scale(${sx},${lerp(1, 0.6, k)})`;
      this.shadow.style.opacity = String(lerp(1, 0.75, k));
      this.root.classList.toggle("bk-closed", p > 0.5);
    }

    resize() { this.pose(this.book.isClosed ? 1 : 0); }

    async setClosed(cover, endpaper) {
      this.leaves.replaceChildren();
      this.place(this.slotL, null);
      this.place(this.slotR, null);
      const leaf = this.coverLeaf = this.makeLeaf(cover, endpaper, true);
      this.setLeafAngle(leaf, 0);
      this.root.classList.add("bk-has-cover");
      this.pose(1);
    }

    makeLeaf(front, back, isCover) {
      const leaf = div("bk-leaf" + (isCover ? " bk-cover-leaf" : ""));
      const f = div("bk-leaf-face bk-front", leaf), bk = div("bk-leaf-face bk-back", leaf);
      if (front) { liveFace(front); front.setAttribute("inert", ""); f.appendChild(front); }
      else f.classList.add("bk-blank");
      if (back) { liveFace(back); back.setAttribute("inert", ""); bk.appendChild(back); }
      else bk.classList.add("bk-blank");
      div("bk-lshade", f); div("bk-lshade", bk);
      this.leaves.appendChild(leaf);
      return leaf;
    }

    setLeafAngle(leaf, a, lift) {
      const deg = -a * 180 / PI;
      const z = (lift || 0) * Math.sin(a);
      leaf.style.transform = `translateZ(${3 + z}px) rotateY(${deg}deg)`;
      const sh = leaf.querySelectorAll(".bk-lshade");
      // Front darkens as it turns away from the light; back brightens as it lands.
      sh[0].style.opacity = String(0.55 * Math.sin(a / 2) * Math.sin(a) + 0.25 * smooth(0.4, 1, a / PI));
      sh[1].style.opacity = String(0.5 * Math.sin(a) * (1 - a / PI) + 0.2 * Math.sin(a));
    }

    shadeSlots(a) {
      // The lifted page shades the page it is about to cover.
      const sL = this.slotL.querySelector(".bk-shade"), sR = this.slotR.querySelector(".bk-shade");
      sR.style.opacity = String(a < PI / 2 ? 0.45 * Math.sin(a) : 0);
      sL.style.opacity = String(a > PI / 2 ? 0.45 * Math.sin(a) : 0);
    }

    async open(right, quick) {
      const b = this.book, leaf = this.coverLeaf;
      this.place(this.slotR, right);
      this.place(this.slotL, null);
      this.root.classList.add("bk-opening");
      const dur = quick ? 760 : 1500;
      await tween(dur, t => {
        const lift = smooth(0, quick ? 0.45 : 0.4, t);
        this.pose(1 - easeInOut(lift));
        const a = PI * easeInOut(smooth(quick ? 0.15 : 0.28, 1, t));
        if (leaf) this.setLeafAngle(leaf, a, 18);
        this.shadeSlots(a * 0.6);
      });
      this.pose(0);
      if (leaf) { const back = leaf.querySelector(".bk-back").firstElementChild; leaf.remove(); this.coverLeaf = null; if (!b.single && back) this.place(this.slotL, back); else this.stash(back); }
      this.shadeSlots(0);
      this.root.classList.remove("bk-opening", "bk-has-cover");
    }

    async flipBlank(ms) {
      const leaf = this.makeLeaf(null, null);
      leaf.classList.add("bk-riffle");
      await tween(ms, t => { const { s, e } = leafAngles(t); this.setLeafAngle(leaf, (s + e) / 2, 6); });
      if (!this.book.single) this.place(this.slotL, null);
      leaf.remove();
    }

    async turn(dir, oldL, oldR, newL, newR) {
      const b = this.book;
      if (reduceMotion()) { await this.show(newL, newR); return; }
      let leaf;
      if (dir > 0) {
        // Old right page lifts and lands on the left as the new left page.
        this.place(this.slotR, null);
        this.place(this.slotR, newR);
        leaf = this.makeLeaf(oldR, b.single ? null : newL);
        this.setLeafAngle(leaf, 0);
      } else {
        this.place(this.slotL, null);
        this.place(this.slotL, newL);
        leaf = this.makeLeaf(newR, b.single ? null : oldL);
        this.setLeafAngle(leaf, PI);
      }
      leaf.classList.add("bk-turning");
      const dur = b.single ? 720 : 900;
      await tween(dur, t => {
        const { s, e } = leafAngles(t);
        const a = dir > 0 ? (s + e) / 2 : PI - (s + e) / 2;
        this.setLeafAngle(leaf, a, 10);
        this.shadeSlots(a);
        if (b.single) leaf.style.opacity = String(dir > 0 ? 1 - smooth(0.55, 1, t) : smooth(0, 0.35, t));
      });
      const front = leaf.querySelector(".bk-front").firstElementChild;
      const back = leaf.querySelector(".bk-back").firstElementChild;
      leaf.remove();
      this.shadeSlots(0);
      [front, back].forEach(f => f && this.stash(f));
      this.place(this.slotL, b.single ? null : newL);
      this.place(this.slotR, newR);
      [oldL, oldR].forEach(f => { if (f && f !== newL && f !== newR) this.stash(f); });
    }

    async show(left, right) {
      this.leaves.replaceChildren();
      this.coverLeaf = null;
      this.root.classList.remove("bk-has-cover");
      this.place(this.slotL, this.book.single ? null : left);
      this.place(this.slotR, right);
      this.pose(0);
    }

    destroy() { this.root.remove(); }
  }

  /* ------------------------------------------------------------------ */
  /* WebGL + HTML-in-Canvas renderer                                     */
  /* ------------------------------------------------------------------ */

  const VS = `#version 300 es
  precision highp float;
  in vec2 a_uv;
  uniform mat4 u_proj, u_model;
  uniform vec2 u_size;      // leaf width, height (px)
  uniform vec3 u_hinge;     // spine position in book space
  uniform float u_s, u_e;   // spine and edge angle
  uniform float u_flat;     // 1: a flat quad at u_rect, no curl
  uniform vec4 u_rect;      // flat quad: x, y (top), w, h in book space
  uniform float u_z;
  out vec2 v_uv;
  out vec3 v_n;
  out vec3 v_pos;
  void main() {
    v_uv = a_uv;
    vec3 p; vec3 n;
    if (u_flat > 0.5) {
      p = vec3(u_rect.x + a_uv.x * u_rect.z, u_rect.y - a_uv.y * u_rect.w, u_z);
      n = vec3(0.0, 0.0, 1.0);
    } else {
      float x = a_uv.x * u_size.x;
      float y = (0.5 - a_uv.y) * u_size.y;
      // The lower corner leads a little, so the page turns on a slight diagonal.
      float lead = 1.0 + 0.24 * (a_uv.y - 0.5) * 2.0;
      float er = clamp(u_s + (u_e - u_s) * lead, u_s, 3.14159265);
      float b = (er - u_s) / u_size.x;
      float X, Z, ang = u_s + b * x;
      if (abs(b) < 1e-5) { X = x * cos(u_s); Z = x * sin(u_s); }
      else { X = (sin(ang) - sin(u_s)) / b; Z = (cos(u_s) - cos(ang)) / b; }
      p = vec3(u_hinge.x + X, y + u_hinge.y, u_hinge.z + Z);
      n = vec3(-sin(ang), 0.0, cos(ang));
    }
    vec4 w = u_model * vec4(p, 1.0);
    v_pos = p;
    v_n = mat3(u_model) * n;
    gl_Position = u_proj * w;
  }`;

  const FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  in vec3 v_n;
  in vec3 v_pos;
  uniform int u_mode;          // 0 page, 1 blank paper, 2 board, 3 page block, 4 desk shadow, 5 cover leaf
  uniform sampler2D u_front, u_back;
  uniform float u_hasFront, u_hasBack;
  uniform vec3 u_paper, u_cloth, u_edge;
  uniform float u_gutter;      // which side the spine is on for a static page: -1 left page, 1 right page, 0 none
  uniform vec2 u_inset;        // cover leaf: endpaper inset as uv fraction (x from spine, y)
  uniform float u_shEdge, u_shAmt, u_alpha;
  uniform sampler2D u_noise;   // 128x128 tiled value noise, linear filtered
  out vec4 o;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // One texture fetch: far cheaper than hashing per pixel, which matters on
  // low-end and software-rendered GPUs.
  float noise(vec2 p) { return texture(u_noise, p / 128.0).r; }
  vec3 light(vec3 c, vec3 n) {
    vec3 L = normalize(vec3(-0.35, 0.5, 1.0));
    float d = dot(normalize(n), L);
    return c * mix(0.6, 1.04, clamp(d * 1.1, 0.0, 1.0));
  }
  vec3 snapshot(vec4 pixel, vec3 base) {
    return mix(base, pixel.rgb, pixel.a);
  }
  vec3 blank(vec2 uv) {
    // Paper with faint lines of type, so a riffled page reads as a page of text.
    vec3 c = u_paper * (0.985 + 0.03 * noise(uv * vec2(180.0, 240.0)));
    float row = floor(uv.y * 34.0);
    float inText = step(0.08, uv.y) * step(uv.y, 0.92) * step(0.12, uv.x) * step(uv.x, 0.88);
    float lineLen = 0.55 + 0.33 * hash(vec2(row, 3.0));
    float onLine = step(0.38, fract(uv.y * 34.0)) * step(fract(uv.y * 34.0), 0.62) * step((uv.x - 0.12) / 0.76, lineLen);
    return mix(c, c * 0.86, inText * onLine * 0.55);
  }
  void main() {
    bool front = gl_FrontFacing;
    vec3 n = front ? v_n : -v_n;
    if (u_mode == 4) {
      vec2 q = v_uv * 2.0 - 1.0;
      float a = smoothstep(1.0, 0.15, length(q * vec2(1.0, 1.15)));
      o = vec4(0.0, 0.0, 0.0, a * 0.42 * u_alpha);
      return;
    }
    if (u_mode == 2) {
      float g = noise(v_uv * vec2(420.0, 520.0)) * 0.06 + noise(v_uv * vec2(60.0, 80.0)) * 0.05;
      o = vec4(light(u_cloth * (0.94 + g), n), u_alpha);
      return;
    }
    if (u_mode == 3) {
      float stripe = 0.9 + 0.1 * step(0.5, fract(v_uv.y * 70.0 + v_uv.x * 70.0));
      o = vec4(u_edge * stripe, u_alpha);
      return;
    }
    vec3 c;
    if (u_mode == 5) {
      // Cover leaf: cloth with the title face on the outside, endpaper inside.
      if (front) c = u_hasFront > 0.5 ? snapshot(texture(u_front, v_uv), u_cloth) : u_cloth;
      else {
        vec2 q = vec2(1.0 - v_uv.x, v_uv.y);
        vec2 in0 = vec2(u_inset.x, u_inset.y), span = vec2(1.0 - u_inset.x, 1.0 - 2.0 * u_inset.y);
        vec2 e = (vec2(v_uv.x, v_uv.y) - vec2(0.0, in0.y)) / vec2(span.x, span.y);
        bool inside = v_uv.x <= span.x && e.y >= 0.0 && e.y <= 1.0;
        c = inside && u_hasBack > 0.5 ? snapshot(texture(u_back, vec2(1.0 - e.x, e.y)), u_cloth) : u_cloth * 0.96;
      }
    } else if (u_mode == 1) {
      c = blank(front ? v_uv : vec2(1.0 - v_uv.x, v_uv.y));
    } else {
      if (front) c = u_hasFront > 0.5 ? snapshot(texture(u_front, v_uv), u_paper) : blank(v_uv);
      else c = u_hasBack > 0.5 ? snapshot(texture(u_back, vec2(1.0 - v_uv.x, v_uv.y)), u_paper) : blank(vec2(1.0 - v_uv.x, v_uv.y));
    }
    if (u_gutter != 0.0) {
      // Static page: darken toward the spine, as a bound page curves into it.
      float d = u_gutter > 0.0 ? v_uv.x : 1.0 - v_uv.x;
      c *= mix(0.86, 1.0, smoothstep(0.0, 0.07, d)) * mix(1.0, 0.985, smoothstep(0.9, 1.0, d));
      float sh = u_shAmt * exp(-abs(v_pos.x - u_shEdge) / 70.0);
      c *= 1.0 - sh;
      o = vec4(c, 1.0);
      return;
    }
    o = vec4(light(c, n), u_alpha);
  }`;

  function readRgb(el, prop, fallback) {
    const v = getComputedStyle(el).getPropertyValue(prop).trim();
    const m = v.match(/(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)/);
    return m ? [m[1] / 255, m[2] / 255, m[3] / 255] : fallback;
  }

  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function mul(a, b) {
    const o = new Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
      o[i * 4 + j] = s;
    }
    return o;
  }
  const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const translate = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const scale = s => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
  function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }
  function rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  function xform(m, p) {
    const x = p[0], y = p[1], z = p[2];
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14], m[3] * x + m[7] * y + m[11] * z + m[15]];
  }

  const T_BLOCK = 9;   // page block thickness, px

  class GlRenderer {
    constructor(book) {
      this.kind = "gl";
      this.book = book;
      const canvas = this.canvas = document.createElement("canvas");
      canvas.className = "bk-canvas";
      canvas.setAttribute("content", "drawable");
      canvas.setAttribute("layoutsubtree", "");
      canvas.setAttribute("aria-label", "Course book");
      const gl = this.gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false });
      if (!gl || !supportsHtmlInCanvas()) throw new Error("HTML-in-Canvas unavailable");
      this.prog = this.program(VS, FS);
      this.loc = {};
      ["u_proj", "u_model", "u_size", "u_hinge", "u_s", "u_e", "u_flat", "u_rect", "u_z", "u_mode", "u_front", "u_back",
        "u_hasFront", "u_hasBack", "u_paper", "u_cloth", "u_edge", "u_gutter", "u_inset", "u_shEdge", "u_shAmt", "u_alpha", "u_noise"]
        .forEach(n => { this.loc[n] = gl.getUniformLocation(this.prog, n); });
      this.mesh = this.grid(40, 10);
      this.noiseTex = this.makeNoise(128);
      this.tex = new Map();          // face -> {t, ok}
      this.faces = new Set();         // faces mounted in the canvas
      this.leaves = [];               // {front, back, s, e, mode, alpha}
      this.state = { left: null, right: null, pose: 0, cover: null, endpaper: null, coverA: 0,
        shEdge: 0, shAmt: 0, leftAlpha: 1 };
      this.probe = gl.createFramebuffer();
      if (!this.probe) throw new Error("Cannot verify page textures");
      this.pixel = new Uint8Array(4);
      this.waiters = [];
      this.animating = 0;
      canvas.addEventListener("paint", e => this.onPaint(e));
      canvas.addEventListener("webglcontextlost", () => book.fallback(this, "WebGL context lost"));
      book.stage.appendChild(canvas);
      this.readColors();
      this.mo = new MutationObserver(() => { this.readColors(); this.touch(); });
      this.mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      this.resize(true);
    }

    program(vs, fs) {
      const gl = this.gl;
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    }

    grid(nx, ny) {
      const gl = this.gl, verts = [], idx = [];
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) verts.push(i / nx, j / ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(this.prog, "a_uv");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao, count: idx.length };
    }

    readColors() {
      const st = this.book.stage;
      this.colors = {
        paper: readRgb(st, "--bk-paper-rgb", [0.97, 0.955, 0.92]),
        cloth: readRgb(st, "--bk-cloth-rgb", [0.2, 0.27, 0.2]),
        edge: readRgb(st, "--bk-edge-rgb", [0.88, 0.85, 0.78]),
      };
    }

    resize() {
      const c = this.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.book.stage.clientWidth, h = this.book.stage.clientHeight;
      this.cw = w; this.ch = h;
      c.style.width = w + "px"; c.style.height = h + "px";
      c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
      for (const f of this.faces) this.sizeFace(f);
      this.touch();
    }

    sizeFace(face) {
      const b = this.book;
      const cover = face.classList.contains("bk-cover");
      face.style.width = (cover ? b.pw + b.bpad : b.pw) + "px";
      face.style.height = (cover ? b.ph + 2 * b.bpad : b.ph) + "px";
    }

    mount(face) {
      if (!face) return;
      if (!this.faces.has(face)) {
        face.setAttribute("drawable", "");
        this.sizeFace(face);
        this.canvas.appendChild(face);
        this.faces.add(face);
        this.tex.set(face, { t: this.newTex(), ok: false });
      }
      hideFace(face);
    }

    unmount(face) {
      if (!face || !this.faces.has(face)) return;
      try { this.canvas.clearElementGeometry(face); } catch (e) {}
      hideFace(face);
      this.faces.delete(face);
      const t = this.tex.get(face);
      if (t) this.gl.deleteTexture(t.t);
      this.tex.delete(face);
      face.style.width = face.style.height = "";
      face.removeAttribute("drawable");
      face.remove();
    }

    newTex() {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([248, 244, 234, 255]));
      return t;
    }

    upload(face) {
      const gl = this.gl, rec = this.tex.get(face);
      if (!rec) return;
      rec.ok = false;
      const { width, height } = this.canvas.getElementImageDefaultSize(face);
      if (!width || !height) throw new Error("Empty page dimensions");
      gl.bindTexture(gl.TEXTURE_2D, rec.t);
      const x = Math.floor(width / 16), y = Math.floor(height / 2);
      this.pixel.fill(0);
      if (rec.w !== width || rec.h !== height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        rec.w = width; rec.h = height;
      } else {
        // Clear one margin pixel so a silent no-op can't pass with stale ink.
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
      }
      gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, face);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.probe);
      try {
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rec.t, 0);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
        const [r, g, b, a] = this.pixel;
        if (!a || !(r || g || b)) throw new Error("Empty page snapshot");
        rec.ok = true;
      } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      }
    }

    // Resolves once every face has a texture, so a turn never starts on a blank page.
    ready(faces) {
      faces = faces.filter(f => f && this.faces.has(f));
      if (faces.every(f => (this.tex.get(f) || {}).ok)) return Promise.resolve();
      return new Promise(resolve => {
        const timer = setTimeout(() => this.book.fallback(this, "Page paint timed out"), 1500);
        this.waiters.push({ faces, finish() { clearTimeout(timer); resolve(); } });
        this.touch();
      });
    }

    touch() { try { this.canvas.requestPaint(); } catch (e) {} }

    onPaint(e) {
      if (this.disposed) return;
      const changed = new Set(e.changedElements);
      try {
        for (const f of this.faces) if (changed.has(f) || !this.tex.get(f).ok) this.upload(f);
      } catch (error) {
        this.book.fallback(this, error);
        return;
      }
      this.waiters = this.waiters.filter(w => {
        if (!w.faces.every(f => this.tex.get(f)?.ok)) return true;
        w.finish();
        return false;
      });
      this.draw();
    }

    model() {
      const b = this.book, k = this.state.pose;
      const tx = b.single ? -b.pw / 2 : lerp(0, -b.pw / 2, k);
      return mul(translate(tx, lerp(0, -28, k), 0),
        mul(rotX(-lerp(0, 46, k) * PI / 180), mul(rotZ(lerp(0, 7, k) * PI / 180), scale(lerp(1, 0.78, k)))));
    }

    proj() {
      const fov = 26 * PI / 180, d = (this.ch / 2) / Math.tan(fov / 2);
      return { m: mul(perspective(fov, this.cw / this.ch, 40, d + 3000), translate(0, 0, -d)), d };
    }

    // Book space (px, y up, origin at the spine) to canvas CSS px.
    toCanvas(P, M, p) {
      const c = xform(P, xform(M, p));
      return [(c[0] / c[3] + 1) / 2 * this.cw, (1 - c[1] / c[3]) / 2 * this.ch];
    }

    makeNoise(n) {
      const gl = this.gl, data = new Uint8Array(n * n);
      let seed = 1234567;
      for (let i = 0; i < data.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; data[i] = seed >>> 24; }
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.activeTexture(gl.TEXTURE0);
      return t;
    }

    draw() {
      const gl = this.gl, b = this.book, st = this.state, L = this.loc;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.mesh.vao);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const { m: P } = this.proj(), M = this.model();
      gl.uniformMatrix4fv(L.u_proj, false, P);
      gl.uniformMatrix4fv(L.u_model, false, M);
      gl.uniform3fv(L.u_paper, this.colors.paper);
      gl.uniform3fv(L.u_cloth, this.colors.cloth);
      gl.uniform3fv(L.u_edge, this.colors.edge);
      gl.uniform1i(L.u_front, 0); gl.uniform1i(L.u_back, 1); gl.uniform1i(L.u_noise, 2);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      const pw = b.pw, ph = b.ph, bp = b.bpad, closed = !!st.cover;

      const flat = (mode, x, y, w, h, z, alpha, gutter) => {
        gl.uniform1f(L.u_flat, 1); gl.uniform4f(L.u_rect, x, y, w, h); gl.uniform1f(L.u_z, z);
        gl.uniform1i(L.u_mode, mode); gl.uniform1f(L.u_alpha, alpha == null ? 1 : alpha);
        gl.uniform1f(L.u_gutter, gutter || 0);
        gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
      };
      const bind = (front, back) => {
        const tf = front && this.tex.get(front), tb = back && this.tex.get(back);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tf ? tf.t : null);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tb ? tb.t : null);
        gl.uniform1f(L.u_hasFront, tf && tf.ok ? 1 : 0); gl.uniform1f(L.u_hasBack, tb && tb.ok ? 1 : 0);
      };
      const leaf = (mode, front, back, s, e, w, h, z, alpha) => {
        bind(front, back);
        gl.uniform1f(L.u_flat, 0); gl.uniform2f(L.u_size, w, h); gl.uniform3f(L.u_hinge, 0, 0, z);
        gl.uniform1f(L.u_s, s); gl.uniform1f(L.u_e, e); gl.uniform1i(L.u_mode, mode);
        gl.uniform1f(L.u_alpha, alpha == null ? 1 : alpha); gl.uniform1f(L.u_gutter, 0);
        gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
      };

      // Opaque static pages go first, so the depth test throws away the board and
      // desk-shadow pixels hidden beneath them instead of shading them.
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.uniform1f(L.u_shEdge, st.shEdge); gl.uniform1f(L.u_shAmt, st.shAmt);
      const pages = () => {
        bind(st.right, null);
        if (st.right) flat(0, 0, ph / 2, pw, ph, T_BLOCK, 1, 1);
        else flat(1, 0, ph / 2, pw, ph, T_BLOCK, 1, 1);
      };
      const leftPage = () => {
        if (!b.single && !closed) {
          if (st.left) { bind(st.left, null); flat(0, -pw, ph / 2, pw, ph, T_BLOCK, st.leftAlpha, -1); }
          else flat(1, -pw, ph / 2, pw, ph, T_BLOCK, 1, -1);
        }
      };
      const leftOpaque = !(st.left && st.leftAlpha < 1);
      pages();
      if (leftOpaque) leftPage();
      gl.uniform1f(L.u_shAmt, 0);

      const open = !closed || st.coverA > PI * 0.5;
      flat(2, 0, ph / 2 + bp, pw + bp, ph + 2 * bp, 0);                               // back board
      if (!b.single && (open && !closed)) flat(2, -pw - bp, ph / 2 + bp, pw + bp, ph + 2 * bp, 0);
      // Page block thickness: lower and outer edges, visible once the book tilts.
      flat(3, 0, -ph / 2 + 2, pw, 2 + T_BLOCK * 0.25, T_BLOCK * 0.5);
      if (!b.single && !closed) flat(3, -pw, -ph / 2 + 2, pw, 2 + T_BLOCK * 0.25, T_BLOCK * 0.5);
      if (!leftOpaque) { gl.uniform1f(L.u_shAmt, st.shAmt); leftPage(); gl.uniform1f(L.u_shAmt, 0); }

      // Shadow on the desk, under everything: tested against depth but never written.
      gl.depthMask(false);
      const shW = (b.single || closed ? pw + bp : 2 * (pw + bp)) * 1.16, shH = (ph + 2 * bp) * 1.18;
      const shX = b.single || closed ? -0.08 * (pw + bp) : -shW / 2;
      flat(4, shX, shH / 2 - 6, shW, shH, -2, 1 - 0.3 * st.pose);
      gl.depthMask(true);

      // Turning leaves, then the cover on top.
      for (const lf of this.leaves) leaf(lf.mode, lf.front, lf.back, lf.s, lf.e, pw, ph, T_BLOCK + 0.6 + (lf.lift || 0), lf.alpha);
      if (closed) {
        const cw = pw + bp, a = st.coverA;
        gl.uniform2f(L.u_inset, bp / cw, bp / (ph + 2 * bp));
        bind(st.cover, st.endpaper);
        gl.uniform1f(L.u_flat, 0); gl.uniform2f(L.u_size, cw, ph + 2 * bp);
        gl.uniform3f(L.u_hinge, 0, 0, lerp(T_BLOCK + 1.2, T_BLOCK + 0.8, a / PI));
        gl.uniform1f(L.u_s, a); gl.uniform1f(L.u_e, Math.min(PI, a * 1.04));
        gl.uniform1i(L.u_mode, 5); gl.uniform1f(L.u_alpha, 1); gl.uniform1f(L.u_gutter, 0);
        gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
      this.syncGeometry(P, M);
    }

    // At rest the visible faces are mapped back onto the canvas so the
    // browser hit-tests clicks, focus and typing to the real elements.
    syncGeometry(P, M) {
      const b = this.book, st = this.state, rest = !this.animating && !st.cover && st.pose === 0;
      for (const f of this.faces) {
        let x0 = null;
        if (rest && f === st.right) x0 = 0;
        else if (rest && !b.single && f === st.left) x0 = -b.pw;
        if (x0 === null) {
          if (f.__live) { try { this.canvas.clearElementGeometry(f); } catch (e) {} f.__live = false; }
          hideFace(f);
          continue;
        }
        const tl = this.toCanvas(P, M, [x0, b.ph / 2, T_BLOCK]);
        const br = this.toCanvas(P, M, [x0 + b.pw, -b.ph / 2, T_BLOCK]);
        const sx = (br[0] - tl[0]) / b.pw, sy = (br[1] - tl[1]) / b.ph;
        try {
          this.canvas.updateElementGeometry(f, { canvasTransform: new DOMMatrix([sx, 0, 0, sy, tl[0], tl[1]]) });
          f.__live = true;
          liveFace(f);
        } catch (e) { /* not snapshotted yet; next paint */ }
      }
    }

    // Loop paint events while something moves.
    // One draw per frame however many tweens overlap (riffling runs several at once).
    // Frames are drawn straight from rAF: the page textures don't change while they
    // move, and requestPaint() would make the browser re-raster every live page's HTML.
    async animate(ms, fn) {
      if (this.disposed) return;
      this.animating++;
      if (!this.raf) {
        const loop = () => { this.draw(); this.raf = this.animating ? requestAnimationFrame(loop) : 0; };
        this.raf = requestAnimationFrame(loop);
      }
      try { await tween(ms, fn); }
      finally { this.animating--; if (!this.animating) this.touch(); }
    }

    keep(faces) {
      // Faces drawn now stay mounted; the rest leave the canvas.
      const want = new Set(faces.filter(Boolean));
      for (const f of Array.from(this.faces)) if (!want.has(f)) this.unmount(f);
    }

    async setClosed(cover, endpaper) {
      [cover, endpaper].forEach(f => this.mount(f));
      Object.assign(this.state, { cover, endpaper, coverA: 0, pose: 1, left: null, right: null });
      this.leaves = [];
      await this.ready([cover]);
      this.touch();
    }

    async open(right, quick) {
      const st = this.state;
      this.mount(right);
      st.right = right;
      await this.ready([right, st.endpaper]);
      const dur = quick ? 760 : 1500;
      await this.animate(dur, t => {
        st.pose = 1 - easeInOut(smooth(0, quick ? 0.45 : 0.4, t));
        st.coverA = PI * easeInOut(smooth(quick ? 0.15 : 0.28, 1, t));
        st.shEdge = (this.book.pw + this.book.bpad) * Math.cos(st.coverA);
        st.shAmt = 0.18 * Math.sin(st.coverA);
      });
      st.pose = 0; st.coverA = PI; st.shAmt = 0;
      const endpaper = st.endpaper;
      st.cover = null;
      st.left = this.book.single ? null : endpaper;
      this.keep([st.left, st.right]);
      this.touch();
    }

    async flipBlank(ms, first) {
      const st = this.state, lf = { mode: 1, front: null, back: null, s: 0, e: 0, lift: 0 };
      this.leaves.push(lf);
      await this.animate(ms, t => {
        const a = leafAngles(t); lf.s = a.s; lf.e = a.e; lf.lift = 2 * Math.sin(a.s);
        st.shEdge = this.book.pw * Math.cos(a.e); st.shAmt = 0.14 * Math.sin(a.s);
      });
      this.leaves = this.leaves.filter(x => x !== lf);
      if (first && !this.book.single) { st.left = null; this.keep([st.right]); }
      st.shAmt = 0;
    }

    async turn(dir, oldL, oldR, newL, newR) {
      const st = this.state, b = this.book;
      if (reduceMotion()) { await this.show(newL, newR); return; }
      [newL, newR].forEach(f => this.mount(f));
      await this.ready([newL, newR, oldL, oldR]);
      const lf = { mode: 0, alpha: 1 };
      if (dir > 0) { lf.front = oldR; lf.back = b.single ? null : newL; st.right = newR; }
      else { lf.front = newR; lf.back = b.single ? null : oldL; st.left = b.single ? null : newL; }
      this.leaves.push(lf);
      const dur = b.single ? 720 : 900;
      await this.animate(dur, t => {
        const a = leafAngles(t);
        if (dir > 0) { lf.s = a.s; lf.e = a.e; }
        else { lf.s = PI - a.e; lf.e = PI - a.s; }
        lf.lift = 2 * Math.sin(lf.s);
        if (b.single) lf.alpha = dir > 0 ? 1 - smooth(0.55, 1, t) : smooth(0, 0.35, t);
        st.shEdge = b.pw * Math.cos((lf.s + lf.e) / 2);
        st.shAmt = 0.16 * Math.sin((lf.s + lf.e) / 2);
      });
      this.leaves = this.leaves.filter(x => x !== lf);
      st.left = b.single ? null : newL; st.right = newR; st.shAmt = 0;
      this.keep([st.left, st.right]);
      this.touch();
    }

    async show(left, right) {
      const st = this.state;
      [left, right].forEach(f => this.mount(f));
      Object.assign(st, { left: this.book.single ? null : left, right, cover: null, pose: 0 });
      this.leaves = [];
      this.keep([st.left, st.right]);
      await this.ready([st.left, st.right]);
      this.touch();
    }

    destroy() {
      this.disposed = true;
      this.mo.disconnect();
      if (this.raf) cancelAnimationFrame(this.raf);
      for (const w of this.waiters.splice(0)) w.finish();
      this.keep([]);
      this.gl.deleteFramebuffer(this.probe);
      this.canvas.remove();
    }
  }

  window.ChronosBook = {
    create: (stage, opts) => new Book(stage, opts),
    supportsHtmlInCanvas,
  };
})();
