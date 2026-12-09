// The web assembler of the avatar kit: an `appearance` → the same character the Program shows.
// Follows catalog/README.md ("Assembling an avatar from appearance") and the parity studio in parity/README.md.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const RIG_HEIGHT = 1.75;
const A_POSE = THREE.MathUtils.degToRad(62);
const Z = new THREE.Vector3(0, 0, 1);

// ---------------------------------------------------------------------------------------------- colour helpers
const S2L = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; S2L[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const L2S = new Uint8ClampedArray(4096);
for (let i = 0; i < 4096; i++) { const c = i / 4095; L2S[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); }
const hexLin = (hex) => [1, 3, 5].map((o) => S2L[parseInt(hex.slice(o, o + 2), 16)]);
const lumaLin = (hex) => { const [r, g, b] = hexLin(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

// ---------------------------------------------------------------------------------------------- the view
export class AvatarView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ kit:object, catalog:object, root?:string, onProgress?:(f:number)=>void }} opts
   */
  constructor(canvas, { kit, catalog, root = '/catalog/', version = '', onProgress = () => {} }) {
    this.canvas = canvas;
    this.kit = kit;
    this.catalog = catalog;
    this.root = root;
    this.q = version ? `?v=${version}` : '';
    this.onProgress = onProgress;
    this.bodies = new Map(catalog.bodies.map((b) => [b.id, b]));
    this.hairColors = new Map(catalog.hairColors.map((c) => [c.id, c.hex]));
    this.skinTones = new Map(catalog.skinTones.map((c) => [c.id, c.hex]));
    this.items = {
      outfits: new Map(catalog.outfits.map((x) => [x.id, x])),
      headwear: new Map(catalog.headwear.map((x) => [x.id, x])),
      accessories: new Map(catalog.accessories.map((x) => [x.id, x])),
    };

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('webgl2');
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.LinearToneMapping;     // the parity studio: linear, exposure 1, sRGB out
    renderer.toneMappingExposure = 1;
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;
    // Lights of the parity studio. Godot's light energy E equals three.js intensity E·π for the same Lambert result.
    const PI = Math.PI;
    const dir = (x, y, z, e) => { const l = new THREE.DirectionalLight(0xffffff, e * PI); l.position.set(-x, -y, -z); scene.add(l); return l; };
    dir(-0.45, -0.55, -0.70, 1.6);   // key  (direction of travel)
    dir(0.60, -0.20, -0.75, 0.5);    // fill
    dir(0.20, -0.40, 0.90, 0.8);     // rim
    scene.add(new THREE.AmbientLight(0x8a8f99, 0.6 * PI));
    // a soft room for reflections on metal, satin and lenses only (the studio has none; metals would read black)
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;   // per material, not scene.environment
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(24, 1, 0.05, 50);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enablePan: false, enableDamping: true, dampingFactor: 0.09, rotateSpeed: 0.8, zoomSpeed: 0.7,
      minPolarAngle: THREE.MathUtils.degToRad(55), maxPolarAngle: THREE.MathUtils.degToRad(105) });
    this.controls.addEventListener('change', () => { this.dirty = true; });

    this.rig = new THREE.Group();
    scene.add(this.rig);
    this.shadow = this.#floorShadow();           // (the motion runtime moves it with the character)
    scene.add(this.shadow);

    this.loader = new GLTFLoader();
    this.partCache = new Map();     // key → Promise<Part>
    this.texCache = new Map();      // path → Promise<Texture>
    this.pixCache = new Map();      // path → Promise<Uint8ClampedArray (1024², RGBA)>
    this.active = new Map();        // key → Part (in the rig)
    this.skinTex = new Map();       // base → { canvas, texture }
    this.expr = { blink: 0, smile: 0 };
    this.view = 'body';
    this.height = RIG_HEIGHT;
    this.seq = 0;
    this.dirty = true;

    this.#resize();
    new ResizeObserver(() => this.#resize()).observe(canvas.parentElement);
    this._tick = (t) => this.#frame(t);
    requestAnimationFrame(this._tick);
    this.#scheduleBlink();
  }

  // ------------------------------------------------------------------------------------------ public
  /** Show an appearance (already validated). Later calls win over earlier ones that are still loading. */
  async setAppearance(app) {
    const token = ++this.seq;
    const body = this.bodies.get(app.body);
    const base = body.base;
    const keys = this.#partKeys(app, base);
    const total = keys.length;
    let done = 0;
    const parts = await Promise.all(keys.map((k) => this.#part(k).then((p) => { done++; this.onProgress(done / total); return p; })));
    const skin = await this.#composeSkin(app, base);
    if (token !== this.seq) return false;

    // swap parts
    for (const [k, p] of this.active) if (!keys.includes(k)) { this.rig.remove(p.scene); this.active.delete(k); }
    parts.forEach((p, i) => { if (!this.active.has(keys[i])) { this.rig.add(p.scene); this.active.set(keys[i], p); } });

    this.app = app;
    const prevHeight = this.height;
    this.height = app.bodyMorphs?.height ?? body.height ?? RIG_HEIGHT;
    this.rig.scale.setScalar(this.height / RIG_HEIGHT);
    this.#hideRegions(keys);
    this.#applyMaterials(app, skin);
    this.#applyMorphs();
    for (const p of this.active.values()) this.#pose(p);
    if (!this.framed || prevHeight !== this.height) this.#frameView(false);   // keep the user's orbit otherwise
    this.dirty = true;
    this.motion?.onAppearance();      // web/js/motion (loaded lazily): the parts changed
    return true;
  }

  /** Back to the still studio pose and the editor's own expression (the motion runtime calls it when it lets go). */
  resetPose() {
    for (const p of this.active.values()) this.#pose(p);
    this.#applyMorphs();
    this.dirty = true;
  }

  setView(view, animate = true) { this.view = view; this.#frameView(animate); }
  /** Turn the camera round the person (0 = front, 90 = their left profile), keeping the view's framing. */
  setAngle(deg, animate = true) { this.azimuth = THREE.MathUtils.degToRad(deg); this.#frameView(animate); this.azimuth = null; }
  setSmile(on) { this.#tweenExpr('smile', on ? 1 : 0, 260); }
  get domElement() { return this.canvas; }

  // ------------------------------------------------------------------------------------------ parts
  #partKeys(app, base) {
    const parts = this.kit.parts;
    const keys = [`base/${base}`, `outfits/${app.clothing.outfit.id}`];
    const hw = app.clothing.headwear?.id;
    if (hw) keys.push(`headwear/${hw}`);
    else if (parts[`hair/${app.hair.style}`]?.file) keys.push(`hair/${app.hair.style}`);   // under headwear the hair is not shown
    if (app.facialHair && parts[`facialHair/${app.facialHair.style}`]?.file) keys.push(`facialHair/${app.facialHair.style}`);
    for (const a of app.accessories || []) if (parts[`accessories/${a.id}:${base}`]?.file) keys.push(`accessories/${a.id}:${base}`);
    return keys.filter((k) => parts[k]?.file);
  }

  #part(key) {
    if (this.partCache.has(key)) return this.partCache.get(key);
    const def = this.kit.parts[key];
    const p = this.loader.loadAsync(`${this.root}glb/${def.file}${this.q}`).then((gltf) => this.#preparePart(key, def, gltf));
    p.catch(() => this.partCache.delete(key));
    this.partCache.set(key, p);
    return p;
  }

  #preparePart(key, def, gltf) {
    const scene = gltf.scene;
    // the _LOD1 twins are optional on the web: drop them
    const lod = [];
    scene.traverse((o) => { if (/_LOD1$/.test(o.name)) lod.push(o); });
    for (const o of lod) o.parent?.remove(o);

    const part = { key, def, scene, meshes: [], bones: [], boneByName: {}, materials: {} };
    for (const [mk, md] of Object.entries(def.materials || {})) part.materials[mk] = this.#makeMaterial(md);
    scene.traverse((o) => {
      if (o.isBone) { o.userData.rest = o.quaternion.clone(); part.bones.push(o); part.boneByName[o.name] = o; }
      if (o.isMesh) {
        const name = o.material?.name || '';
        const [mk, region] = name.split('@');
        const mat = part.materials[mk];
        if (mat) o.material = mat;
        o.frustumCulled = false;
        part.meshes.push({ mesh: o, matKey: mk, region: region || null });
      }
    });
    return part;
  }

  #hideRegions(keys) {
    for (const p of this.active.values()) {
      const hiddenBy = p.def.hiddenBy || {};
      for (const m of p.meshes) {
        m.mesh.visible = !m.region || !keys.some((k) => (hiddenBy[k] || []).includes(m.region));
      }
    }
  }

  // ------------------------------------------------------------------------------------------ materials
  #makeMaterial(md) {
    const cls = md.class;
    const physical = cls === 'Satin' || cls === 'Hair' || cls === 'Lens' || cls === 'Skin';
    const M = physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const mat = new M({
      color: new THREE.Color(md.color || '#ffffff'),
      roughness: md.rough ?? 0.7,
      metalness: md.metal ?? 0,
      side: md.doubleSided || cls === 'Sheer' ? THREE.DoubleSide : THREE.FrontSide,
    });
    if (cls === 'Metal' || cls === 'Lens' || cls === 'Satin') {
      mat.envMap = this.envTex;
      mat.envMapIntensity = cls === 'Satin' ? 0.25 : 0.9;
    }
    if (md.normal) {
      this.#texture(`tex/${md.normal}.png`, false).then((t) => {
        const tex = t.clone();
        tex.repeat.set(md.uvScale || 1, md.uvScale || 1);
        tex.needsUpdate = true;
        mat.normalMap = tex;
        mat.normalScale.set(md.normalStrength ?? 1, md.normalStrength ?? 1);
        mat.needsUpdate = true;
        this.dirty = true;
      }).catch(() => {});
    }
    if (cls === 'Satin') Object.assign(mat, { sheen: 0.3, sheenRoughness: 0.35 });
    if (cls === 'Hair') Object.assign(mat, { sheen: 0.15, sheenRoughness: 0.5 });
    if (cls === 'Lens') Object.assign(mat, { transparent: true, opacity: md.alpha ?? 0.15, depthWrite: false });
    if (cls === 'Skin') Object.assign(mat, { specularIntensity: 0.7 });   // Godot specular 0.35 ≈ F0 0.028
    mat.userData.def = md;
    return mat;
  }

  #texture(path, srgb) {
    const k = `${path}|${srgb}`;
    if (!this.texCache.has(k)) {
      const p = new THREE.TextureLoader().loadAsync(this.root + path + this.q).then((t) => {
        t.flipY = false;                      // glTF UV convention
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
        return t;
      });
      this.texCache.set(k, p);
    }
    return this.texCache.get(k);
  }

  #slotColors(partKey, app) {
    const [kind, rest] = partKey.split('/');
    if (kind === 'outfits') return { item: this.items.outfits.get(app.clothing.outfit.id), colors: app.clothing.outfit.colors };
    if (kind === 'headwear') return { item: this.items.headwear.get(app.clothing.headwear.id), colors: app.clothing.headwear.colors };
    if (kind === 'accessories') {
      const id = rest.split(':')[0];
      return { item: this.items.accessories.get(id), colors: (app.accessories || []).find((a) => a.id === id)?.colors };
    }
    return { item: null, colors: null };
  }

  #applyMaterials(app, skin) {
    const hairHex = this.hairColors.get(app.hair.color);
    const fhHex = app.facialHair ? this.hairColors.get(app.facialHair.color) : hairHex;
    for (const [key, p] of this.active) {
      const { item, colors } = this.#slotColors(key, app);
      for (const [mk, mat] of Object.entries(p.materials)) {
        const md = mat.userData.def;
        let hex = md.color || '#ffffff';
        if (md.slot) hex = colors?.[md.slot] || item?.colorSlots?.find((s) => s.id === md.slot)?.default || hex;
        if (md.tint === 'hair') hex = hairHex;
        if (md.tint === 'facialHair') hex = fhHex;
        if (md.tint === 'skin') {
          mat.map = skin; mat.color.set(0xffffff); mat.needsUpdate = true;
          continue;
        }
        if (md.tint === 'eye') {
          this.#texture(this.kit.eyes[app.eyes.color], true).then((t) => { mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true; this.dirty = true; }).catch(() => {});
          continue;
        }
        if (md.textureByColor) {
          // the shemagh: its check pattern per palette colour, UV × uvScale, as base colour
          const name = String(md.texture).replace('{color}', hex.slice(1).toLowerCase());
          this.#texture(`tex/${name}.png`, true).then((t) => {
            const tex = t.clone(); tex.repeat.set(md.uvScale || 1, md.uvScale || 1); tex.needsUpdate = true;
            mat.map?.dispose?.(); mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true; this.dirty = true;
          }).catch(() => {});
          continue;
        }
        mat.color.set(hex);
        if (key.startsWith('accessories/') && mk === 'frame') {
          // a light frame is metal, a dark one acetate
          const metal = lumaLin(hex) > 0.16;
          mat.metalness = metal ? 1 : 0; mat.roughness = metal ? 0.30 : 0.35;
        }
      }
    }
  }

  // ------------------------------------------------------------------------------------------ skin
  async #pixels(path) {
    if (!this.pixCache.has(path)) {
      const p = fetch(this.root + path + this.q).then((r) => { if (!r.ok) throw new Error(path); return r.blob(); })
        .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
        .then((bmp) => {
          const c = document.createElement('canvas');
          c.width = 1024; c.height = 1024;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(bmp, 0, 0, 1024, 1024);
          return g.getImageData(0, 0, 1024, 1024).data;
        });
      p.catch(() => this.pixCache.delete(path));
      this.pixCache.set(path, p);
    }
    return this.pixCache.get(path);
  }

  /** The `skin` material's base colour (README step 7), composed in linear RGB on the CPU. */
  async #composeSkin(app, base) {
    const S = this.kit.skin;
    const parts = this.kit.parts;
    const skinHex = this.skinTones.get(app.skin);
    const hairHex = this.hairColors.get(app.hair.color);
    const browHex = this.hairColors.get(app.brows.color);
    const layers = S.layers[base];
    const hw = !!app.clothing.headwear;
    const scalpDef = !hw ? S.scalp[parts[`hair/${app.hair.style}`]?.scalp] : null;
    let beard = null;
    if (app.facialHair) {
      const paint = parts[`facialHair/${app.facialHair.style}`]?.paint;
      if (paint && S.beard[paint]) beard = { mask: S.beard[paint].mask, density: S.beard[paint].density, mix: S.beardMix, hex: this.hairColors.get(app.facialHair.color) };
    } else if (base === 'M') {
      beard = { mask: S.beard.full.mask, density: S.shaveDensity, mix: S.shaveMix, hex: hairHex };   // a shaved man
    }
    const browMask = S.brows[app.brows.style];
    const [baseP, marksP, scalpP, beardP, browP] = await Promise.all([
      this.#pixels(layers.base), this.#pixels(layers.marks),
      scalpDef ? this.#pixels(scalpDef.mask) : null, beard ? this.#pixels(beard.mask) : null, browMask ? this.#pixels(browMask) : null,
    ]);

    let slot = this.skinTex.get(base);
    if (!slot) {
      const canvas = document.createElement('canvas');
      canvas.width = 1024; canvas.height = 1024;
      const texture = new THREE.CanvasTexture(canvas);
      texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
      slot = { canvas, texture, ctx: canvas.getContext('2d'), key: '' };
      this.skinTex.set(base, slot);
    }
    const key = [skinHex, hairHex, browHex, scalpDef?.mask, beard?.mask, beard?.hex, beard?.density, browMask].join('|');
    if (slot.key === key) return slot.texture;
    slot.key = key;

    const sk = hexLin(skinHex);
    const mouth = S.mouth, dark = S.dark, browAdd = S.browAdd;
    const hair = hexLin(hairHex);
    const sc = [0, 1, 2].map((i) => hair[i] * S.scalpMix[0] + sk[i] * S.scalpMix[1]);
    const sd = scalpDef ? scalpDef.density : 0;
    const bh = beard ? hexLin(beard.hex) : [0, 0, 0];
    const bc = [0, 1, 2].map((i) => bh[i] * (beard?.mix[0] ?? 0) + sk[i] * (beard?.mix[1] ?? 0));
    const bd = beard ? beard.density : 0;
    const bw = hexLin(browHex);
    const brc = [0, 1, 2].map((i) => bw[i] * 0.30 + browAdd[i]);
    const brd = S.browDensity;

    const img = slot.ctx.createImageData(1024, 1024);
    const out = img.data;
    const n = 1024 * 1024;
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      let r = sk[0] * S2L[baseP[o]], g = sk[1] * S2L[baseP[o + 1]], b = sk[2] * S2L[baseP[o + 2]];
      let a = marksP[o] / 255;
      if (a) { r += (mouth[0] - r) * a; g += (mouth[1] - g) * a; b += (mouth[2] - b) * a; }
      if (scalpP) { a = (scalpP[o] / 255) * sd; if (a) { r += (sc[0] - r) * a; g += (sc[1] - g) * a; b += (sc[2] - b) * a; } }
      if (beardP) { a = (beardP[o] / 255) * bd; if (a) { r += (bc[0] - r) * a; g += (bc[1] - g) * a; b += (bc[2] - b) * a; } }
      if (browP) { a = (browP[o] / 255) * brd; if (a) { r += (brc[0] - r) * a; g += (brc[1] - g) * a; b += (brc[2] - b) * a; } }
      a = marksP[o + 1] / 255;
      if (a) { r += (dark[0] - r) * a; g += (dark[1] - g) * a; b += (dark[2] - b) * a; }
      out[o] = L2S[Math.min(4095, Math.max(0, (r * 4095) | 0))];
      out[o + 1] = L2S[Math.min(4095, Math.max(0, (g * 4095) | 0))];
      out[o + 2] = L2S[Math.min(4095, Math.max(0, (b * 4095) | 0))];
      out[o + 3] = 255;
    }
    slot.ctx.putImageData(img, 0, 0);
    slot.texture.needsUpdate = true;
    return slot.texture;
  }

  // ------------------------------------------------------------------------------------------ morphs & pose
  #applyMorphs() {
    const app = this.app;
    if (!app) return;
    const body = this.bodies.get(app.body);
    const w = { ...app.face };
    w.body_build = app.bodyMorphs?.build ?? body.build ?? 0;
    w.body_shoulders = app.bodyMorphs?.shoulders ?? body.shoulders ?? 0;
    for (const [k, v] of Object.entries(this.expr)) w[k] = v;
    this.motion?.overlayMorphs(w);    // while the character is moving its face belongs to the motion runtime
    for (const p of this.active.values()) {
      for (const { mesh } of p.meshes) {
        const dict = mesh.morphTargetDictionary;
        if (!dict) continue;
        for (const [name, idx] of Object.entries(dict)) mesh.morphTargetInfluences[idx] = w[name] ?? 0;
      }
    }
    this.dirty = true;
  }

  /** The parity studio's A-pose: upper arms 62° down about +Z from the rest T-pose, nothing else. Every part has
   *  its own copy of the same rig, so the same rotations are applied to each. */
  #pose(p) {
    for (const b of p.bones) b.quaternion.copy(b.userData.rest);
    p.scene.updateMatrixWorld(true);
    const pq = new THREE.Quaternion(), wq = new THREE.Quaternion(), rz = new THREE.Quaternion();
    for (const [name, sign] of [['LeftArm', -1], ['RightArm', 1]]) {
      const b = p.boneByName[name];
      if (!b || !b.parent) continue;
      b.parent.getWorldQuaternion(pq);
      wq.copy(pq).multiply(b.quaternion);
      rz.setFromAxisAngle(Z, sign * A_POSE);
      wq.premultiply(rz);
      b.quaternion.copy(pq.invert().multiply(wq));
      b.updateMatrixWorld(true);
    }
  }

  // ------------------------------------------------------------------------------------------ camera
  #viewParams() {
    const h = this.height;
    const s = h / RIG_HEIGHT;
    const aspect = this.camera.aspect || 1;
    if (this.view === 'head') {
      const fov = 20, y = 0.925 * h;
      const dist = Math.max(1.05 * s, (0.21 * s) / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect));
      return { fov, target: new THREE.Vector3(0, y, 0), dist };
    }
    const fov = 24, y = 0.52 * h;
    const dist = Math.max(4.4 * s, (0.82 * s) / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspect));
    return { fov, target: new THREE.Vector3(0, y, 0), dist };
  }

  #frameView(animate) {
    const { fov, target, dist } = this.#viewParams();
    const c = this.controls;
    // keep the current orbit direction (azimuth), reset the elevation to level
    const az = this.azimuth ?? (Math.atan2(this.camera.position.x - c.target.x, this.camera.position.z - c.target.z) || 0);
    const toPos = new THREE.Vector3(target.x + Math.sin(az) * dist, target.y, target.z + Math.cos(az) * dist);
    c.minDistance = dist * 0.55;
    c.maxDistance = dist * 1.6;
    if (!animate || !this.framed) {
      this.camera.fov = fov; this.camera.updateProjectionMatrix();
      c.target.copy(target); this.camera.position.copy(toPos); c.update();
      this.framed = true; this.dirty = true;
      return;
    }
    const from = { pos: this.camera.position.clone(), tgt: c.target.clone(), fov: this.camera.fov };
    const t0 = performance.now(), dur = 650;
    this.tween = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - (1 - k) ** 3;
      this.camera.position.lerpVectors(from.pos, toPos, e);
      c.target.lerpVectors(from.tgt, target, e);
      this.camera.fov = from.fov + (fov - from.fov) * e;
      this.camera.updateProjectionMatrix();
      this.dirty = true;
      if (k >= 1) this.tween = null;
    };
  }

  #resize() {
    const el = this.canvas.parentElement;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.app) this.#frameView(false);
    this.dirty = true;
  }

  // ------------------------------------------------------------------------------------------ life
  #tweenExpr(name, to, ms) {
    const from = this.expr[name];
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      this.expr[name] = from + (to - from) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
      this.#applyMorphs();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  #scheduleBlink() {
    setTimeout(() => {
      if (!document.hidden && this.app && !this.noBlink) {
        this.#tweenExpr('blink', 1, 70);
        setTimeout(() => this.#tweenExpr('blink', 0, 110), 120);
      }
      this.#scheduleBlink();
    }, 2600 + Math.random() * 3800);
  }

  #floorShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.32)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.12)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.9), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.002;
    m.renderOrder = -1;
    return m;
  }

  #frame(now) {
    requestAnimationFrame(this._tick);
    if (this.tween) this.tween(now);
    this.motion?.frame(now);          // poses the character, the set and the camera, and asks for a redraw
    const moved = this.controls.update();
    if (moved || this.dirty) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  }
}
