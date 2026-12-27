// Shows creatures in the browser with three.js: one instanced mesh per kind of shape and texture,
// with each shape's colour, alpha, shine, sharpness and sheen carried per instance. `CreatureView`
// is the full, interactive view; `Thumbnails` draws many small pictures with one renderer.
//
// Textures are wrapped onto shapes from three sides at once (triplanar mapping): the picture is
// projected along each axis of the shape and blended by which way the surface faces, so there are
// no seams or pinched poles, and every shape wears its texture the same way.

import {
  toRgb,
  type CreatureCamera,
  type LaidShape,
  type PathStep,
  type Pattern,
  type Placement,
  type ShapeName,
  type TurtleAt,
  type Value,
} from "@genocode/core";
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  DirectionalLight,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  MeshPhongMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  type Texture,
  Vector3,
  Vector2,
  WebGLRenderer,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { creatureBounds, shapeGeometry, type Detail } from "./geometry.js";
import {
  backgroundRamp,
  FIELD_OF_VIEW,
  frameCamera,
  LIGHTS,
  type CameraPlacement,
  type Side,
} from "./look.js";
import { PathOverlay } from "./path.js";
import { ShapeHandles, type HandleMode } from "./handles.js";
import { Floor } from "./floor.js";
import { TurtleMark } from "./turtlemark.js";
import { strokeRings, type TubeRings } from "./stroke.js";
import { GpuTubes } from "./tubes.js";
import {
  fieldKey,
  onFieldReady,
  patternMiddle,
  patternSheen,
  readyPixels,
  textureKey,
} from "./texture.js";

/** How big a pattern background is, in pixels along each side. */
const BACKGROUND_SIZE = 512;

/** How long, in seconds, a shape's old picture takes to fade into its new one. */
const FADE_TIME = 1.5;

/** How far a worn texture leans towards the shape's own colour (docs/LANGUAGE.md section 14). */
const HINT = 0.2;

/**
 * Adds per-instance shine (x), sharpness (y), alpha (z) and sheen (w) to the Phong material, and
 * how much of its texture each shape wears. The sheen is a texture finish's white glow at the
 * edges, where the surface turns away from the eye. A worn texture shows its own colours with a
 * hint of the shape's, blended with the plain colour by the wear; while its picture changes, the
 * old one fades into the new.
 */
function addInstanceLook(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      [
        "#include <common>",
        "attribute vec4 instanceLook;",
        "attribute float instanceWear;",
        "varying vec4 vLook;",
        "varying float vWear;",
      ].join("\n"),
    )
    .replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vShapePosition;\nvarying vec3 vShapeNormal;",
    )
    .replace(
      "#include <begin_vertex>",
      [
        "#include <begin_vertex>",
        "vLook = instanceLook;",
        "vWear = instanceWear;",
        "vShapePosition = position;",
        "vShapeNormal = normal;",
      ].join("\n"),
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      [
        "#include <common>",
        "varying vec4 vLook;",
        "varying float vWear;",
        "varying vec3 vShapePosition;",
        "varying vec3 vShapeNormal;",
        "#ifdef USE_MAP",
        "uniform sampler2D previousMap;",
        "uniform float previousOn;",
        "uniform float fade;",
        // The shape fits a 1×1×1 box about its middle, so each projection covers it once.
        "vec3 triplanar( sampler2D picture ) {",
        "  vec3 facing = pow( abs( normalize( vShapeNormal ) ), vec3( 4.0 ) );",
        "  facing /= facing.x + facing.y + facing.z;",
        "  vec3 p = vShapePosition + 0.5;",
        "  return texture2D( picture, p.yz ).rgb * facing.x + texture2D( picture, p.xz ).rgb * facing.y",
        "    + texture2D( picture, p.xy ).rgb * facing.z;",
        "}",
        "#endif",
      ].join("\n"),
    )
    .replace("#include <map_fragment>", "")
    .replace(
      "#include <color_fragment>",
      [
        "#include <color_fragment>",
        "#ifdef USE_MAP",
        "vec3 plain = diffuseColor.rgb;",
        "vec3 hint = mix( vec3( 1.0 ), plain / max( max( plain.r, max( plain.g, plain.b ) ), 0.05 ), " +
          HINT.toFixed(2) +
          " );",
        "vec3 worn = triplanar( map ) * hint;",
        "if ( previousOn > 0.5 ) worn = mix( triplanar( previousMap ) * hint, worn, smoothstep( 0.0, 1.0, fade ) );",
        "diffuseColor.rgb = mix( plain, worn, vWear );",
        "#endif",
        "diffuseColor.a *= vLook.z;",
      ].join("\n"),
    )
    .replace(
      "#include <opaque_fragment>",
      [
        "float edge = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );",
        "outgoingLight += vec3( vLook.w * 0.5 * pow( edge, 3.0 ) );",
        "#include <opaque_fragment>",
      ].join("\n"),
    )
    .replace(
      "#include <lights_phong_fragment>",
      [
        "BlinnPhongMaterial material;",
        "material.diffuseColor = diffuseColor.rgb;",
        "material.specularColor = vec3( vLook.x );",
        "material.specularShininess = 4.0 + vLook.y * 124.0;",
        "material.specularStrength = 1.0;",
      ].join("\n"),
    );
}

/** A shape's texture, unless it wears none of it. */
function wornTexture(s: LaidShape): Pattern | null {
  return s.wear > 0 ? s.texture : null;
}

/** A picture for a fade's empty side. */
const NOTHING = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
NOTHING.needsUpdate = true;

/** A material's fade from an old picture into its own: each material has its own. */
interface Fade {
  previousMap: { value: Texture };
  previousOn: { value: number };
  fade: { value: number };
}

/**
 * A material for shapes, or with `vertexColors` for strokes, whose colour and look are carried by
 * each corner rather than by each shape.
 */
function makeMaterial(
  transparent: boolean,
  map?: Texture,
  vertexColors = false,
): MeshPhongMaterial {
  const material = new MeshPhongMaterial({
    color: 0xffffff,
    transparent,
    depthWrite: !transparent,
    map: map ?? null,
    vertexColors,
  });
  const fade: Fade = {
    previousMap: { value: NOTHING },
    previousOn: { value: 0 },
    fade: { value: 1 },
  };
  material.userData["fade"] = fade;
  // three runs this once for each material, so each keeps its own fade while sharing the program.
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, fade);
    addInstanceLook(shader);
  };
  // Keeps three from sharing the compiled program with plain Phong materials.
  material.customProgramCacheKey = () => "genocode-instance-look";
  return material;
}

/** A texture made from a pattern's picture, which can be recoloured in place. */
function patternTexture(pixels: Uint8ClampedArray<ArrayBuffer>, size: number): DataTexture {
  const texture = new DataTexture(pixels, size, size, RGBAFormat);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

/** A one-pixel texture of a pattern's middle colour, worn until its picture is ready. */
function standInTexture(p: Pattern): DataTexture {
  const [r, g, b] = patternMiddle(p);
  return patternTexture(new Uint8ClampedArray([r * 255, g * 255, b * 255, 255]), 1);
}

/**
 * A material for shapes wearing one texture, and the picture it shows: `field` is undefined for
 * a stand-in, which is never recoloured. While it fades in, `previous` is the picture it fades
 * from and when the fade began.
 */
interface Textured {
  material: MeshPhongMaterial;
  texture: DataTexture;
  field: string | undefined;
  previous?: { texture: DataTexture; since: number } | undefined;
}

/**
 * A mesh of shapes kept from frame to frame, with room for `room` of them. Its geometry shares the
 * shape's corners with every other mesh of that shape and owns only what each shape carries.
 */
interface Pooled {
  mesh: InstancedMesh;
  room: number;
  look: InstancedBufferAttribute;
  wear: InstancedBufferAttribute;
  /** How many creatures in a row it has gone unused. */
  idle: number;
}

/** How many creatures in a row a kept mesh may go unused before it's let go. */
const LONGEST_IDLE = 120;

function pooledMesh(base: BufferGeometry, material: MeshPhongMaterial, room: number): Pooled {
  const geometry = new BufferGeometry();
  geometry.setIndex(base.getIndex());
  for (const name of Object.keys(base.attributes)) {
    geometry.setAttribute(name, base.getAttribute(name));
  }
  const look = new InstancedBufferAttribute(new Float32Array(room * 4), 4);
  const wear = new InstancedBufferAttribute(new Float32Array(room), 1);
  look.setUsage(DynamicDrawUsage);
  wear.setUsage(DynamicDrawUsage);
  geometry.setAttribute("instanceLook", look);
  geometry.setAttribute("instanceWear", wear);
  const mesh = new InstancedMesh(geometry, material, room);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // The camera is framed on the creature, so nothing is gained by working out what's in view.
  mesh.frustumCulled = false;
  return { mesh, room, look, wear, idle: 0 };
}

/** Lets a kept mesh go, leaving the shape's shared corners on the graphics card for the others. */
function release(p: Pooled): void {
  const geometry = p.mesh.geometry;
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== "instanceLook" && name !== "instanceWear") geometry.deleteAttribute(name);
  }
  geometry.setIndex(null);
  geometry.dispose();
  p.mesh.dispose();
}

/** How see-through the shapes are while the turtle's path is drawn over them: their alpha's share. */
const FADED = 0.25;

/** How much of the way to the camera a dance's zoom can bring the creature. */
const NEAREST = 0.75;

/** Light strengths in three are scaled by π compared with the software renderer's. */
const LIGHT_SCALE = Math.PI;

/** The scene both views draw: lights, the creature's shapes and the background. */
class CreatureScene {
  readonly scene = new Scene();
  /** Whether a shape's new picture fades in; small pictures, such as thumbnails, just switch. */
  fades = true;
  readonly creature = new Group();
  private readonly opaque = makeMaterial(false);
  private readonly seeThrough = makeMaterial(true);
  private readonly opaqueStrokes = makeMaterial(false, undefined, true);
  private readonly seeThroughStrokes = makeMaterial(true, undefined, true);
  /** The strokes' tubes, kept from frame to frame: the graphics card makes their corners. */
  private readonly opaqueTubes = new GpuTubes(this.opaqueStrokes);
  private readonly seeThroughTubes = new GpuTubes(this.seeThroughStrokes);
  /** The textured materials in use, by texture and whether they're see-through. */
  private textured = new Map<string, Textured>();
  /**
   * What each textured group of shapes wore last time, so while a new picture is drawn the shapes
   * keep the one they had, as a dance or morph moves on. A group is known by its kind of shape and
   * its place among the groups of that kind.
   */
  private worn = new Map<string, Textured>();
  /** The shapes' meshes, kept to be filled again: by kind of shape, in the order they're used. */
  private readonly pool = new Map<string, Pooled[]>();
  /** The plain background on show (a colour or a gradient), so the same one isn't made again. */
  private plainFill: string | undefined;
  /** The background asked for last, to show again once its picture is ready. */
  fill: Value | undefined;
  /** The pattern background, kept so a new hue only recolours it. */
  private backgroundPattern: { texture: DataTexture; field: string; look: string } | undefined;
  private aspect = 1;
  shapes: readonly LaidShape[] = [];
  /** The creature's focus point, if it has one: where the camera looks. */
  focus: readonly [number, number, number] | undefined;
  /** The creature's own camera (`camera`), if it places one: where it's seen from. */
  own: CreatureCamera | undefined;
  private readonly lights: { light: DirectionalLight; direction: Vector3 }[] = [];
  /** The turtle's path, drawn over the creature when asked for. */
  readonly path = new PathOverlay();
  /** The turtle, drawn over the creature while one is built by hand. */
  readonly turtle = new TurtleMark();
  /** The squares under a creature while it's built by hand. */
  readonly floor = new Floor();
  /** The shapes are drawn faded, so the path shows through them. */
  faded = false;

  constructor() {
    this.scene.add(this.creature);
    this.scene.add(this.path.group, this.turtle.group, this.floor.lines);
    this.scene.add(new AmbientLight(0xffffff, LIGHTS.ambient * LIGHT_SCALE));
    for (const l of [LIGHTS.key, LIGHTS.fill]) {
      const light = new DirectionalLight(0xffffff, l.strength * LIGHT_SCALE);
      light.position.set(...l.direction);
      this.scene.add(light);
      this.lights.push({ light, direction: new Vector3(...l.direction) });
    }
    this.setBackground(undefined);
  }

  /** Turns the creature as a whole by `turn` and moves it by `offset`, as a dance does. */
  pose(turn: Quaternion, offset: Vector3): void {
    this.creature.quaternion.copy(turn);
    this.creature.position.copy(offset);
    this.path.group.quaternion.copy(turn);
    this.path.group.position.copy(offset);
    this.turtle.group.quaternion.copy(turn);
    this.turtle.group.position.copy(offset);
  }

  /** Turns the lights with the camera, by `turn`, so every side is lit as the front is. */
  turnLights(turn: Quaternion): void {
    for (const { light, direction } of this.lights) {
      light.position.copy(direction).applyQuaternion(turn);
    }
  }

  setCreature(
    shapes: readonly LaidShape[],
    detail: Detail,
    focus?: readonly [number, number, number],
  ): void {
    this.creature.clear();
    this.shapes = shapes;
    this.focus = focus;
    const groups = new Map<string, LaidShape[]>();
    const strokes: { tube: TubeRings; seeThrough: boolean }[] = [];
    for (const s of shapes) {
      if (s.shape === "stroke") {
        const tube = s.points && strokeRings(s.points, detail);
        const alphas = s.points?.map((p) => p.colour.a) ?? [];
        if (tube && alphas.some((a) => a > 0)) {
          strokes.push({ tube, seeThrough: this.faded || alphas.some((a) => a < 0.999) });
        }
        continue;
      }
      if (s.colour.a <= 0) continue;
      const t = wornTexture(s);
      const seeThrough = this.faded || s.colour.a < 0.999;
      const key = `${s.shape}|${s.mirrored}|${seeThrough}|${t ? textureKey(t) : ""}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(s);
    }
    const old = this.textured;
    const wornBefore = this.worn;
    this.textured = new Map();
    this.worn = new Map();
    const places = new Map<string, number>();
    const taken = new Map<string, number>();
    const colour = new Color();
    for (const [key, members] of groups) {
      const [shape, mirrored, transparent] = key.split("|");
      const seeThrough = transparent === "true";
      const pattern = wornTexture(members[0]!);
      let material = seeThrough ? this.seeThrough : this.opaque;
      if (pattern) {
        const kind = `${shape}|${mirrored}|${transparent}`;
        const place = places.get(kind) ?? 0;
        places.set(kind, place + 1);
        const slot = `${kind}#${place}`;
        const t = this.texturedMaterial(pattern, seeThrough, old, wornBefore.get(slot));
        this.worn.set(slot, t);
        material = t.material;
      }
      const sheen = pattern ? patternSheen(pattern) : 0;
      const n = members.length;
      const kind = `${shape}|${mirrored}|${detail}`;
      const used = taken.get(kind) ?? 0;
      taken.set(kind, used + 1);
      let kept = this.pool.get(kind);
      if (kept === undefined) this.pool.set(kind, (kept = []));
      let p = kept[used];
      if (p === undefined || p.room < n) {
        if (p) release(p);
        const base = shapeGeometry(shape as ShapeName, mirrored === "true", detail);
        // Room to spare, so a creature that grows a little keeps its meshes.
        p = pooledMesh(base, material, Math.max(16, Math.ceil(n * 1.25)));
        kept[used] = p;
      }
      p.idle = 0;
      const mesh = p.mesh;
      mesh.material = material;
      mesh.count = n;
      // For finding the shape under the pointer.
      mesh.userData["members"] = members;
      const matrices = mesh.instanceMatrix.array;
      const look = p.look.array;
      const wear = p.wear.array;
      const fade = this.faded ? FADED : 1;
      for (let i = 0; i < n; i++) {
        const s = members[i]!;
        matrices.set(s.matrix, i * 16);
        const [r, g, b] = toRgb(s.colour);
        mesh.setColorAt(i, colour.setRGB(r, g, b, SRGBColorSpace));
        look[i * 4] = s.shine;
        look[i * 4 + 1] = s.sharpness;
        look[i * 4 + 2] = s.colour.a * fade;
        // The finish's sheen comes and goes with the texture.
        look[i * 4 + 3] = sheen * s.wear;
        wear[i] = s.wear;
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      p.look.needsUpdate = true;
      p.wear.needsUpdate = true;
      // See-through meshes are drawn from the back to the front, by where their shapes are now.
      if (seeThrough) mesh.computeBoundingSphere();
      this.creature.add(mesh);
    }
    // Meshes no creature has needed for a while are let go.
    for (const [kind, kept] of this.pool) {
      const used = taken.get(kind) ?? 0;
      for (let k = kept.length - 1; k >= used; k--) {
        const p = kept[k]!;
        if (++p.idle <= LONGEST_IDLE) continue;
        release(p);
        kept.splice(k, 1);
      }
    }
    for (const seeThrough of [false, true]) {
      const these = strokes.filter((s) => s.seeThrough === seeThrough).map((s) => s.tube);
      if (these.length === 0) continue;
      const tubes = seeThrough ? this.seeThroughTubes : this.opaqueTubes;
      tubes.set(these, this.faded ? FADED : 1);
      this.creature.add(tubes.mesh);
    }
    const kept = new Set(this.textured.values());
    for (const t of old.values()) {
      if (kept.has(t)) continue;
      t.material.dispose();
      if (!this.showing(t.texture)) t.texture.dispose();
      if (t.previous && !this.showing(t.previous.texture)) t.previous.texture.dispose();
    }
    this.stepFades();
  }

  /** Whether a picture is on show, in a material or as the one a material fades from. */
  private showing(texture: DataTexture): boolean {
    for (const t of this.textured.values()) {
      if (t.texture === texture || t.previous?.texture === texture) return true;
    }
    return false;
  }

  /** Moves every fade on to now. Says whether any is still going. */
  stepFades(now = performance.now()): boolean {
    let going = false;
    for (const t of new Set(this.textured.values())) {
      const fade = t.material.userData["fade"] as Fade;
      const p = t.previous;
      if (p === undefined) continue;
      const f = (now - p.since) / 1000 / FADE_TIME;
      if (f >= 1) {
        t.previous = undefined;
        if (!this.showing(p.texture)) p.texture.dispose();
        fade.previousMap.value = NOTHING;
        fade.previousOn.value = 0;
        fade.fade.value = 1;
      } else {
        fade.previousMap.value = p.texture;
        fade.previousOn.value = 1;
        fade.fade.value = f;
        going = true;
      }
    }
    return going;
  }

  /**
   * The material for shapes wearing `p`: the one already in use; or one left over from the last
   * creature with the same picture, recoloured (so a hue that follows the music costs little); or
   * a new one. While the picture is being drawn, the shapes keep what they wore (`worn`), or wear
   * the palette's middle colour.
   */
  private texturedMaterial(
    p: Pattern,
    seeThrough: boolean,
    old: Map<string, Textured>,
    worn: Textured | undefined,
  ): Textured {
    const key = `${textureKey(p)}|${seeThrough}`;
    const field = `${fieldKey(p)}|${seeThrough}`;
    let t = this.textured.get(key) ?? old.get(key);
    if (t === undefined || t.field === undefined) {
      const pixels = readyPixels(p);
      if (pixels === undefined) {
        if (worn) {
          t = worn;
        } else {
          const texture = standInTexture(p);
          t = { material: makeMaterial(seeThrough, texture), texture, field: undefined };
        }
        // Kept under its own name, so it isn't taken for the real picture later.
        this.textured.set(`waiting|${key}|${this.textured.size}`, t);
        return t;
      }
      t = [...old.values()].find((c) => c.field === field && !this.inUse(c));
      if (t) {
        (t.texture.image.data as Uint8ClampedArray).set(pixels);
        t.texture.needsUpdate = true;
      } else {
        const texture = patternTexture(pixels, Math.sqrt(pixels.length / 4));
        t = { material: makeMaterial(seeThrough, texture), texture, field };
        // A new picture for these shapes: the one they wore fades into it.
        if (this.fades && worn && worn.texture !== texture) {
          t.previous = { texture: worn.texture, since: performance.now() };
        }
      }
    }
    this.textured.set(key, t);
    return t;
  }

  private inUse(t: Textured): boolean {
    for (const v of this.textured.values()) if (v === t) return true;
    return false;
  }

  /** A background's fill: a colour, a gradient or a pattern. */
  setBackground(fill: Value | undefined): void {
    this.fill = fill;
    if (typeof fill === "object" && fill.type === "pattern" && fill.kind !== null) {
      this.setPatternBackground(fill);
      return;
    }
    // The same colour or gradient as is on show: a dance asks for it again every frame.
    const plain = JSON.stringify(fill) ?? "";
    if (plain === this.plainFill) return;
    this.plainFill = plain;
    this.backgroundPattern = undefined;
    const rows = 256;
    const ramp = backgroundRamp(fill, rows);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = rows;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(1, rows);
    ramp.forEach((c, i) => {
      const row = rows - 1 - i;
      image.data.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], row * 4);
    });
    ctx.putImageData(image, 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const old = this.scene.background;
    this.scene.background = texture;
    if (old && "dispose" in old) old.dispose();
  }

  /** Shows a pattern behind the creature, recolouring the one on show if it's the same picture. */
  private setPatternBackground(p: Pattern): void {
    const field = fieldKey(p, BACKGROUND_SIZE);
    const look = textureKey(p, BACKGROUND_SIZE);
    const shown = this.backgroundPattern;
    if (shown && shown.field === field && shown.look === look) return;
    // While the picture is drawn, the background stays as it was.
    const pixels = readyPixels(p, BACKGROUND_SIZE);
    if (pixels === undefined) return;
    if (shown && shown.field === field && this.scene.background === shown.texture) {
      (shown.texture.image.data as Uint8ClampedArray).set(pixels);
      shown.texture.needsUpdate = true;
      shown.look = look;
      return;
    }
    const texture = patternTexture(pixels, BACKGROUND_SIZE);
    texture.generateMipmaps = false;
    texture.minFilter = texture.magFilter;
    const old = this.scene.background;
    this.scene.background = texture;
    this.plainFill = undefined;
    if (old && "dispose" in old) old.dispose();
    this.backgroundPattern = { texture, field, look };
    this.coverBackground();
  }

  /** The view's width over its height, so a pattern background covers it without stretching. */
  setAspect(aspect: number): void {
    this.aspect = aspect;
    this.coverBackground();
  }

  /** Fits a square pattern background to cover the view, cutting off what's left over. */
  private coverBackground(): void {
    const texture = this.backgroundPattern?.texture;
    if (!texture) return;
    const a = this.aspect;
    texture.repeat.set(a > 1 ? 1 : a, a > 1 ? 1 / a : 1);
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
  }

  /**
   * Points the camera at the whole creature, from the front and a little above; or at `around`,
   * other shapes than the ones on show. `upright` frames a creature that only turns about its up
   * axis by its height and width separately (`frameCamera`).
   */
  frame(
    camera: PerspectiveCamera,
    aspect: number,
    side?: Side,
    around: Around = { shapes: this.shapes, focus: this.focus, camera: this.own },
    upright = false,
  ): CameraPlacement {
    this.aspect = aspect;
    this.coverBackground();
    const bounds = creatureBounds(around.shapes, around.focus);
    const placement = frameCamera(bounds, aspect, side, upright, around.camera);
    camera.position.set(...placement.position);
    camera.up.set(...placement.up);
    camera.near = placement.near / 4;
    camera.far = placement.far * 4;
    camera.aspect = aspect;
    camera.lookAt(...placement.target);
    camera.updateProjectionMatrix();
    return placement;
  }

  dispose(): void {
    this.setCreature([], "low");
    for (const kept of this.pool.values()) kept.forEach(release);
    this.pool.clear();
    this.path.dispose();
    this.turtle.dispose();
    this.floor.dispose();
    const background = this.scene.background;
    if (background && "dispose" in background) background.dispose();
    this.opaque.dispose();
    this.seeThrough.dispose();
    this.opaqueStrokes.dispose();
    this.seeThroughStrokes.dispose();
    this.opaqueTubes.dispose();
    this.seeThroughTubes.dispose();
  }
}

/** Shapes to frame the camera on, with their focus point and own camera if they have them. */
export interface Around {
  shapes: readonly LaidShape[];
  focus?: readonly [number, number, number] | undefined;
  camera?: CreatureCamera | undefined;
}

export class CreatureView {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 1000);
  private readonly look = new CreatureScene();
  private readonly controls: OrbitControls;
  private readonly resizeObserver: ResizeObserver;
  private frameRequested = false;
  /** The camera's turn in the front view, which the lights are set for. */
  private readonly frontTurn = new Quaternion();
  private readonly stopListening: () => void;
  private readonly ray = new Raycaster();
  private hovered: PathStep | undefined;
  /** Whether the creature is framed as one that only turns about its up axis (`frameUpright`). */
  private upright = false;
  /**
   * The camera follows the creature's own camera (`camera`) as it moves, until the viewer moves
   * the camera themselves or `fitView` does; `resetView` and `viewFrom` start following again.
   */
  private following = true;
  /**
   * How near and far the camera saw when the creature was last framed, and how far away it stood.
   * `draw` moves both with the camera, so nothing is cut off however far or near it goes.
   */
  private sight = { near: 0.1, far: 1000, distance: 1 };
  /** Where the pointer went down, to tell a click from a drag of the camera. */
  private downAt: { x: number; y: number } | undefined;
  /** Called when the pointer moves onto a step of the path, or off the path (undefined). */
  onPathHover: ((step: PathStep | undefined) => void) | undefined;
  /** Called when a shape of the creature is clicked, while the path isn't drawn. */
  onShapeClick: ((shape: LaidShape) => void) | undefined;
  /** Called as a handle reshapes the shape it's on, and once more (`done`) when it's let go. */
  onHandle: ((placement: Placement, done: boolean) => void) | undefined;
  private readonly handles: ShapeHandles;
  /** Called each time the view is drawn, as when the camera has moved. */
  onDraw: (() => void) | undefined;
  /** Called when a step of the path is clicked. */
  onPathClick: ((step: PathStep) => void) | undefined;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => this.requestFrame());
    this.controls.addEventListener("start", () => (this.following = false));
    this.handles = new ShapeHandles(this.camera, canvas, this.controls, () => this.requestFrame());
    this.handles.onChange = (placement, done) => this.onHandle?.(placement, done);
    this.look.scene.add(this.handles.group);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    canvas.addEventListener("pointermove", this.pointerMove);
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("pointerleave", this.pointerLeave);
    // A texture's picture drawn elsewhere is ready: show it.
    this.stopListening = onFieldReady(() => {
      this.look.setCreature(this.look.shapes, "high", this.look.focus);
      this.look.setBackground(this.look.fill);
      this.requestFrame();
    });
  }

  /**
   * Replaces the creature on show. With `keepView`, the camera stays where the viewer left it.
   * With `"unless-inside"`, it stays too, unless the new creature has grown round it, such as a much
   * bigger one pasted over a small one, which would show nothing from inside: that's framed afresh.
   * A camera zoomed in on purpose stays. Morphing and dancing keep the camera whatever the creature
   * does. `focus` is the creature's focus point, if it has one: where the camera looks.
   *
   * `own` is the creature's own camera, if it places one (`camera`): the camera stands there,
   * and moves with it from one build to the next, unless the viewer has moved the camera since
   * the view was last reset.
   */
  setCreature(
    shapes: readonly LaidShape[],
    keepView: boolean | "unless-inside" = false,
    focus?: readonly [number, number, number],
    own?: CreatureCamera,
  ): void {
    // Only asked when it matters: finding a creature's bounds looks at every shape.
    const wasInside =
      keepView === "unless-inside" &&
      !(this.look.own && this.following) &&
      this.cameraInside(this.look.shapes, this.look.focus);
    this.look.setCreature(shapes, "high", focus);
    this.look.own = own;
    const swallowed =
      keepView === "unless-inside" && !wasInside && !own && this.cameraInside(shapes, focus);
    if (!keepView || swallowed) this.resetView();
    else if (own && this.following) this.followOwn();
    this.requestFrame();
  }

  /** Puts the camera where the creature's own camera is, keeping the lights set for the front. */
  private followOwn(): void {
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    this.look.frame(this.camera, aspect, undefined, { ...this.around(), camera: undefined });
    this.frontTurn.copy(this.camera.quaternion);
    const placement = this.look.frame(this.camera, aspect, undefined, this.around());
    this.controls.target.set(...placement.target);
    this.see(placement);
    this.controls.update();
  }

  /** The creature on show, to frame the camera on. */
  private around(): Around {
    return { shapes: this.look.shapes, focus: this.look.focus, camera: this.look.own };
  }

  /**
   * Draws the turtle's path over the creature, with the shapes faded so it shows through; without
   * one, shows the creature as usual. Call it after `setCreature`, with the path of the same build.
   */
  setPath(path: readonly PathStep[] | undefined): void {
    const faded = path !== undefined;
    if (faded !== this.look.faded) {
      this.look.faded = faded;
      this.look.setCreature(this.look.shapes, "high", this.look.focus);
    }
    const { radius } = creatureBounds(this.look.shapes, this.look.focus);
    this.look.path.set(path, radius > 0 ? radius : 1);
    if (!faded) this.hover(undefined);
    this.requestFrame();
  }

  /**
   * Draws the turtle over the creature, where it stands; without one, hides it. Call it after
   * `setCreature`, with a turtle of the same build.
   */
  setTurtle(turtle: TurtleAt | undefined): void {
    const { radius } = creatureBounds(this.look.shapes, this.look.focus);
    this.look.turtle.set(turtle, radius > 0 ? radius : 1);
    this.requestFrame();
  }

  /**
   * Lays a floor of squares under the creature, or takes it away, and gives how wide a square is.
   * Call it after `setCreature`.
   */
  setFloor(on: boolean): number | undefined {
    const square = this.look.floor.set(
      on ? creatureBounds(this.look.shapes, this.look.focus) : undefined,
    );
    this.requestFrame();
    return square;
  }

  /** A direction as it looks from the camera: how far right, up and towards the viewer it goes. */
  onScreen(direction: readonly [number, number, number]): [number, number, number] {
    return new Vector3(...direction)
      .applyQuaternion(this.camera.quaternion.clone().invert())
      .toArray();
  }

  /** Lights up the steps of the path for which `which` is true; undefined lights none up. */
  highlightPath(which: ((step: PathStep) => boolean) | undefined): void {
    this.look.path.highlight(which);
    this.requestFrame();
  }

  private readonly pointerMove = (e: PointerEvent): void => {
    // While a button is down the camera is being moved, not the path looked at.
    if (e.buttons !== 0 || !this.look.faded) return;
    this.hover(this.stepAt(e));
  };

  private readonly pointerDown = (e: PointerEvent): void => {
    this.downAt = { x: e.clientX, y: e.clientY };
  };

  private readonly pointerUp = (e: PointerEvent): void => {
    const d = this.downAt;
    this.downAt = undefined;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    if (!this.look.faded) {
      if (this.onShapeClick && !this.handles.busy) {
        const shape = this.shapeAt(e);
        if (shape) this.onShapeClick(shape);
      }
      return;
    }
    const step = this.stepAt(e);
    if (step) this.onPathClick?.(step);
  };

  /** Aims the ray from the camera through the pointer. */
  private aim(e: PointerEvent): DOMRect {
    const box = this.canvas.getBoundingClientRect();
    const at = new Vector2(
      ((e.clientX - box.left) / box.width) * 2 - 1,
      -((e.clientY - box.top) / box.height) * 2 + 1,
    );
    this.ray.setFromCamera(at, this.camera);
    return box;
  }

  /** The shape of the creature under the pointer, if any: the nearest to the eye. */
  private shapeAt(e: PointerEvent): LaidShape | undefined {
    this.aim(e);
    const meshes = this.look.creature.children.filter((o) => o.userData["members"] !== undefined);
    // The meshes are used again from creature to creature, so their bounds are found afresh.
    for (const m of meshes) (m as InstancedMesh).boundingSphere = null;
    const hit = this.ray.intersectObjects(meshes, false)[0];
    if (hit?.instanceId === undefined) return undefined;
    return (hit.object.userData["members"] as LaidShape[])[hit.instanceId];
  }

  /**
   * Where a spot on the screen is for this turtle: how far across, up and along from where it
   * stands, in its own steps (as `move` takes them), on the flat sheet through the turtle that
   * faces the viewer. Undefined when the spot isn't on the picture.
   */
  pointOnTurtle(
    turtle: TurtleAt,
    clientX: number,
    clientY: number,
  ): [number, number, number] | undefined {
    const box = this.canvas.getBoundingClientRect();
    if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) {
      return undefined;
    }
    const at = new Vector2(
      ((clientX - box.left) / box.width) * 2 - 1,
      -((clientY - box.top) / box.height) * 2 + 1,
    );
    this.ray.setFromCamera(at, this.camera);
    const origin = new Vector3(...turtle.position);
    const facing = this.camera.getWorldDirection(new Vector3());
    const along = this.ray.ray.direction.dot(facing);
    if (Math.abs(along) < 1e-6) return undefined;
    const t = origin.clone().sub(this.ray.ray.origin).dot(facing) / along;
    const hit = this.ray.ray.origin.clone().addScaledVector(this.ray.ray.direction, t).sub(origin);
    const part = (i: 0 | 1 | 2) => hit.dot(new Vector3(...turtle.axes[i])) / (turtle.size[i] || 1);
    return [part(0), part(1), part(2)];
  }

  /**
   * Puts handles on a shape, for reshaping it by hand: `turtle` is the turtle that laid it and
   * `shape` how its `lay` places it on that turtle. Without them, takes the handles away.
   */
  setHandles(
    turtle: TurtleAt | undefined,
    shape: Placement | undefined,
    mode: HandleMode = "stretch",
  ): void {
    this.handles.set(turtle, shape, mode);
    this.requestFrame();
  }

  private readonly pointerLeave = (): void => this.hover(undefined);

  private hover(step: PathStep | undefined): void {
    if (step === this.hovered) return;
    this.hovered = step;
    this.canvas.style.cursor = step ? "pointer" : "";
    this.onPathHover?.(step);
  }

  /** The step of the path under the pointer, if any. */
  private stepAt(e: PointerEvent): PathStep | undefined {
    const box = this.aim(e);
    // About 6 pixels either side, at the distance the camera looks at.
    const distance = this.camera.position.distanceTo(this.controls.target);
    const across = 2 * distance * Math.tan(((this.camera.fov / 2) * Math.PI) / 180);
    this.ray.params.Line = { threshold: (across / Math.max(1, box.height)) * 6 };
    return this.look.path.pick(this.ray);
  }

  /** Whether the camera is within these shapes' bounds. */
  private cameraInside(
    shapes: readonly LaidShape[],
    focus: readonly [number, number, number] | undefined,
  ): boolean {
    if (shapes.length === 0) return false;
    const { centre, radius } = creatureBounds(shapes, focus);
    return this.camera.position.distanceTo(new Vector3(...centre)) < radius;
  }

  /** Shows a background's fill: a colour, a gradient or a pattern. */
  setBackground(fill: Value | undefined): void {
    this.look.setBackground(fill);
    this.requestFrame();
  }

  /**
   * Frames the creature from now on as one that only turns about its up axis, as an upright dance
   * does: by its height and its width separately, so a tall creature fills a tall screen. It
   * doesn't move the camera; the next `viewFrom` or `resetView` does.
   */
  frameUpright(on: boolean): void {
    this.upright = on;
  }

  /** Frames the whole creature, seen from the front and a little above. */
  resetView(): void {
    this.viewFrom(undefined);
  }

  /**
   * Frames the whole creature, seen straight on from one side; without one, as `resetView`. With
   * `around`, it frames those shapes instead of the ones on show: morphing and dancing frame the
   * first creature of the loop, whichever is on show, so the others are seen at the same size.
   */
  viewFrom(side: Side | undefined, around?: Around): void {
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    this.following = true;
    const shown = around ?? this.around();
    // The lights are set for the front view, so note where that is first.
    this.look.frame(this.camera, aspect, undefined, { ...shown, camera: undefined });
    this.frontTurn.copy(this.camera.quaternion);
    const placement = this.look.frame(this.camera, aspect, side, shown, this.upright);
    this.controls.target.set(...placement.target);
    this.see(placement);
    this.controls.minDistance = 0;
    this.controls.maxDistance =
      new Vector3(...placement.position).distanceTo(this.controls.target) * 8;
    this.controls.update();
    this.requestFrame();
  }

  /**
   * Steps the camera back or forward until the whole creature shows, still looking from the side
   * the viewer chose. `also` is a spot to keep in the picture too, such as where the turtle stands.
   */
  fitView(also?: readonly [number, number, number]): void {
    const bounds = creatureBounds(this.look.shapes, this.look.focus);
    const centre = new Vector3(...bounds.centre);
    let radius = bounds.radius > 0 ? bounds.radius : 1;
    if (also) radius = Math.max(radius, centre.distanceTo(new Vector3(...also)) * 1.2);
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const placement = frameCamera({ ...bounds, radius }, aspect);
    const distance = new Vector3(...placement.position).distanceTo(centre);
    const back = this.camera.position.clone().sub(this.controls.target);
    if (back.lengthSq() === 0) back.set(0, 0, 1);
    // From here the camera is the viewer's, not the creature's own.
    this.following = false;
    this.controls.target.copy(centre);
    this.camera.position.copy(centre).addScaledVector(back.normalize(), distance);
    this.see(placement);
    this.controls.minDistance = 0;
    this.controls.maxDistance = distance * 8;
    this.controls.update();
    this.requestFrame();
  }

  /** Stops the viewer turning, moving and zooming the camera with the mouse, or lets them again. */
  lockCamera(locked: boolean): void {
    this.controls.enabled = !locked;
  }

  /**
   * Turns the creature as a whole about its middle (`turn` is a quaternion: x, y, z, w) and brings
   * it `nearness` of the way (0 to 1) towards the camera, as a dance does. The camera stays put, so
   * the viewer can still look round.
   */
  setPose(turn: readonly [number, number, number, number], nearness = 0): void {
    const q = new Quaternion(...turn);
    const middle = this.controls.target;
    const towardsCamera = this.camera.position.clone().sub(middle);
    const offset = middle
      .clone()
      .sub(middle.clone().applyQuaternion(q))
      .addScaledVector(towardsCamera, NEAREST * Math.min(Math.max(nearness, 0), 1));
    this.look.pose(q, offset);
    this.requestFrame();
  }

  /**
   * Draws `ratio` pixels for each pixel of the canvas as shown, as when filming it at a set size;
   * without one, as many as the screen has.
   */
  setPixelRatio(ratio?: number): void {
    this.renderer.setPixelRatio(ratio ?? window.devicePixelRatio);
    this.resize();
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.look.setAspect(w / h);
    this.camera.updateProjectionMatrix();
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      // Damping keeps the view moving for a moment after the mouse lets go, and a fading picture
      // keeps it drawing until the fade is done.
      if (this.controls.update()) this.requestFrame();
      if (this.look.stepFades()) this.requestFrame();
      this.draw();
    });
  }

  /** Notes how near and far a camera placed this way sees, with room to spare. */
  private see(placement: CameraPlacement): void {
    const distance = new Vector3(...placement.position).distanceTo(
      new Vector3(...placement.target),
    );
    this.sight = { near: placement.near / 4, far: placement.far * 4, distance };
  }

  private draw(): void {
    // Zoomed out it sees further, and zoomed in it sees nearer things.
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.camera.near =
      this.sight.near * Math.min(1, Math.max(1e-3, distance / this.sight.distance));
    this.camera.far = this.sight.far + distance;
    this.camera.updateProjectionMatrix();
    this.look.turnLights(this.camera.quaternion.clone().multiply(this.frontTurn.clone().invert()));
    this.renderer.render(this.look.scene, this.camera);
    this.onDraw?.();
  }

  /** The view as it is now, as a PNG picture `scale` times as big as it's shown. */
  picture(scale = 2): Promise<Blob | null> {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.draw();
    return new Promise((resolve) =>
      this.canvas.toBlob((blob) => {
        this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(w, h, false);
        this.requestFrame();
        resolve(blob);
      }, "image/png"),
    );
  }

  dispose(): void {
    this.stopListening();
    this.canvas.removeEventListener("pointermove", this.pointerMove);
    this.canvas.removeEventListener("pointerdown", this.pointerDown);
    this.canvas.removeEventListener("pointerup", this.pointerUp);
    this.canvas.removeEventListener("pointerleave", this.pointerLeave);
    this.resizeObserver.disconnect();
    this.handles.dispose();
    this.controls.dispose();
    this.look.dispose();
    this.renderer.dispose();
  }
}

/**
 * Draws creatures into small 2D canvases, such as the tiles of a breeding grid, with one shared
 * WebGL renderer: browsers only allow a few WebGL canvases at once. Shapes are drawn with less
 * detail than in `CreatureView`, which is plenty at tile size and much quicker.
 */
export class Thumbnails {
  private readonly renderer: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 1000);
  private readonly look = new CreatureScene();

  constructor() {
    this.look.fades = false;
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  }

  /**
   * Draws a creature and its background to fill `target`, at the target's own pixel size, looking
   * at its focus point if it has one, from its own camera if it places one.
   */
  draw(
    target: HTMLCanvasElement,
    shapes: readonly LaidShape[],
    background: Value | undefined,
    focus?: readonly [number, number, number],
    own?: CreatureCamera,
  ): void {
    const w = target.width;
    const h = target.height;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.look.setCreature(shapes, "low", focus);
    this.look.own = own;
    this.look.setBackground(background);
    // The lights are set for the front view: a creature's own camera turns them with it.
    this.look.frame(this.camera, w / h, undefined, { shapes, focus });
    const front = this.camera.quaternion.clone().invert();
    this.look.frame(this.camera, w / h);
    this.look.turnLights(this.camera.quaternion.clone().multiply(front));
    this.renderer.render(this.look.scene, this.camera);
    const ctx = target.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(this.renderer.domElement, 0, 0, w, h);
  }

  dispose(): void {
    this.look.dispose();
    this.renderer.dispose();
  }
}
