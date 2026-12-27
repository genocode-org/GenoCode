import { build, buildBackground, check, SHAPES, type LaidShape } from "@genocode/core";
import { Box3 } from "three";
import { describe, expect, it } from "vitest";
import { Floor, squareSize } from "./floor.js";
import { creatureBounds, shapeGeometry } from "./geometry.js";
import { backgroundRamp, DEFAULT_BACKGROUND, frameCamera } from "./look.js";
import { rasterize } from "./software.js";
import { strokeMesh } from "./stroke.js";

function shapes(body: string): LaidShape[] {
  const r = check(`creature T\n${body}\n`);
  expect(r.diagnostics).toEqual([]);
  return build(r).shapes;
}

describe("shape geometry", () => {
  it("fits every shape in a 1×1×1 box centred on the turtle", () => {
    for (const shape of SHAPES) {
      const box = new Box3().setFromBufferAttribute(
        shapeGeometry(shape, false).getAttribute("position") as never,
      );
      for (const v of [box.min, box.max]) {
        for (const c of [v.x, v.y, v.z]) expect(Math.abs(c)).toBeLessThanOrEqual(0.5 + 1e-6);
      }
    }
  });

  it("runs tubes and cones along the heading, with the cone's tip at the front", () => {
    for (const shape of ["tube", "cone"] as const) {
      const box = new Box3().setFromBufferAttribute(
        shapeGeometry(shape, false).getAttribute("position") as never,
      );
      expect(box.max.z - box.min.z).toBeCloseTo(1);
    }
    const pos = shapeGeometry("cone", false).getAttribute("position");
    let tipZ = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (Math.hypot(pos.getX(i), pos.getY(i)) < 1e-6) tipZ = Math.max(tipZ, pos.getZ(i));
    }
    expect(tipZ).toBeCloseTo(0.5);
  });

  it("lays rings and donuts around the heading, 1 across", () => {
    for (const shape of ["ring", "donut"] as const) {
      const box = new Box3().setFromBufferAttribute(
        shapeGeometry(shape, false).getAttribute("position") as never,
      );
      expect(box.max.x - box.min.x).toBeCloseTo(1);
      expect(box.max.z - box.min.z).toBeLessThan(0.5);
    }
  });

  it("winds mirrored shapes the other way", () => {
    const plain = shapeGeometry("cube", false).getIndex()!.array;
    const mirrored = shapeGeometry("cube", true).getIndex()!.array;
    expect([mirrored[0], mirrored[1], mirrored[2]]).toEqual([plain[0], plain[2], plain[1]]);
    expect(shapeGeometry("cube", false).getIndex()!.array[1]).toBe(plain[1]); // the original is untouched
  });
});

describe("strokes", () => {
  const strokeOf = (body: string) => shapes(body).find((s) => s.shape === "stroke")!;
  const corner = (a: Float32Array, i: number) => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];

  it("runs a straight stroke through its points, as wide as its shapes, with rounded ends", () => {
    const mesh = strokeMesh(strokeOf("stroke {\n  lay\n  forward 2\n  lay\n}").points!)!;
    for (let i = 0; i < mesh.position.length / 3; i++) {
      const [x, y, z] = corner(mesh.position, i);
      expect(Math.hypot(x!, y!)).toBeLessThanOrEqual(0.5 + 1e-6);
      expect(z!).toBeGreaterThanOrEqual(-0.5 - 1e-6);
      expect(z!).toBeLessThanOrEqual(2.5 + 1e-6);
    }
    const zs = Array.from(
      { length: mesh.position.length / 3 },
      (_, i) => mesh.position[i * 3 + 2]!,
    );
    expect(Math.min(...zs)).toBeCloseTo(-0.5);
    expect(Math.max(...zs)).toBeCloseTo(2.5);
  });

  it("keeps its width when the turtle steps sideways along it, so the side axis runs along the tube", () => {
    for (const step of ["move (1, 0, 0)", "move (0, 1, 0)"]) {
      const mesh = strokeMesh(
        strokeOf(`stroke {\n  repeat 4 {\n    lay\n    ${step}\n  }\n}`).points!,
      )!;
      const axis = step === "move (1, 0, 0)" ? 0 : 1;
      let widest = 0;
      for (let i = 0; i < mesh.position.length / 3; i++) {
        const p = corner(mesh.position, i);
        p[axis] = 0;
        widest = Math.max(widest, Math.hypot(p[0]!, p[1]!, p[2]!));
      }
      expect(widest).toBeCloseTo(0.5);
    }
  });

  it("faces every triangle outwards, also on curved, flattened and mirrored strokes", () => {
    for (const body of [
      "stroke {\n  repeat 6 {\n    lay { grow (0.6, 0.2, 1) }\n    forward 1\n    yaw 40\n    roll 30\n  }\n}",
      "mirror x\nstroke {\n  repeat 6 {\n    lay\n    forward 1\n    pitch 35\n  }\n}",
    ]) {
      const mesh = strokeMesh(strokeOf(body).points!)!;
      const { position: p, normal: n, index } = mesh;
      for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [index[t]!, index[t + 1]!, index[t + 2]!];
        const [pa, pb, pc] = [corner(p, a), corner(p, b), corner(p, c)];
        const u = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
        const v = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
        const face = [
          u[1]! * v[2]! - u[2]! * v[1]!,
          u[2]! * v[0]! - u[0]! * v[2]!,
          u[0]! * v[1]! - u[1]! * v[0]!,
        ];
        if (Math.hypot(face[0]!, face[1]!, face[2]!) < 1e-9) continue; // a tip's empty triangle
        const normals = [corner(n, a), corner(n, b), corner(n, c)];
        const out = normals.reduce(
          (sum, m) => sum + m[0]! * face[0]! + m[1]! * face[1]! + m[2]! * face[2]!,
          0,
        );
        expect(out).toBeGreaterThan(0);
      }
    }
  });

  it("blends colours along the stroke as mix does", () => {
    const mesh = strokeMesh(
      strokeOf("stroke {\n  colour red\n  lay\n  forward 4\n  colour blue\n  lay\n}").points!,
    )!;
    // Halfway from red to blue the short way round is magenta, not a dull mix of the two.
    const corners = mesh.position.length / 3;
    let best = 0;
    for (let i = 0; i < corners; i++) {
      if (Math.abs(mesh.position[i * 3 + 2]! - 2) > 0.3) continue;
      const [r, g, b] = corner(mesh.colour, i);
      best = Math.max(best, Math.min(r!, b!) - g!);
    }
    expect(best).toBeGreaterThan(0.8);
  });

  it("draws nothing for points all in one place", () => {
    expect(
      strokeMesh(strokeOf("stroke {\n  lay\n  forward 1\n  lay\n}").points!.slice(0, 1)),
    ).toBeUndefined();
  });

  it("is drawn by the software renderer and framed by the camera", () => {
    const body = "colour red\nstroke {\n  repeat 5 {\n    lay\n    forward 1\n  }\n}";
    expect(creatureBounds(shapes(body)).radius).toBeGreaterThan(2);
    const img = rasterize(shapes(body), { width: 64, height: 64 });
    const at = (img.width * 32 + 32) * 4;
    expect(img.data[at]).toBeGreaterThan(150);
    expect(img.data[at + 1]).toBeLessThan(40);
  });
});

describe("framing", () => {
  it("puts a sphere round every shape", () => {
    const b = creatureBounds(shapes("lay\nforward 4\nlay"));
    expect(b.centre).toEqual([0, 0, 2]);
    expect(b.radius).toBeCloseTo(Math.hypot(1, 1, 5) / 2);
    expect(creatureBounds([])).toEqual({
      centre: [0, 0, 0],
      radius: 1,
      upright: { height: 1, around: 1 },
    });
  });

  it("centres the sphere on a focus point, reaching the furthest shape", () => {
    const b = creatureBounds(shapes("lay\nforward 4\nlay"), [0, 0, 0]);
    expect(b.centre).toEqual([0, 0, 0]);
    expect(b.radius).toBeCloseTo(Math.hypot(0.5, 0.5, 4.5));
    expect(creatureBounds([], [1, 2, 3])).toEqual({
      centre: [1, 2, 3],
      radius: 1,
      upright: { height: 1, around: 1 },
    });
  });

  it("puts an upright cylinder round every shape, about the same centre", () => {
    // A column of balls, 6 high, on the focus point at its foot.
    const b = creatureBounds(shapes("pitch -90\nrepeat 6 {\n  lay\n  forward 1\n}"), [0, 0, 0]);
    expect(b.upright!.height).toBeCloseTo(5.5);
    expect(b.upright!.around).toBeCloseTo(Math.hypot(0.5, 0.5));
  });

  it("frames an upright creature by its height on a tall screen", () => {
    const tall = {
      centre: [0, 0, 0] as [number, number, number],
      radius: 5,
      upright: { height: 5, around: 1 },
    };
    const sphere = frameCamera(tall, 9 / 16);
    const cylinder = frameCamera(tall, 9 / 16, undefined, true);
    // Much nearer, so it fills the height instead of a square across the width.
    expect(cylinder.position[2]).toBeLessThan(sphere.position[2] * 0.6);
    // Still far enough that its top and bottom stay in the picture.
    const half = (20 * Math.PI) / 180;
    expect(cylinder.position[2] - 1).toBeGreaterThan(5 / Math.tan(half));
    // A wide creature on a tall screen is framed by its width.
    const wide = {
      centre: [0, 0, 0] as [number, number, number],
      radius: 3,
      upright: { height: 1, around: 3 },
    };
    const w = frameCamera(wide, 9 / 16, undefined, true).position[2];
    expect(w - 3).toBeGreaterThan(3 / (Math.tan(half) * (9 / 16)));
  });

  it("frames as a sphere when seen from a side, or without the cylinder", () => {
    const bounds = {
      centre: [0, 0, 0] as [number, number, number],
      radius: 5,
      upright: { height: 5, around: 1 },
    };
    expect(frameCamera(bounds, 0.5, "front", true)).toEqual(frameCamera(bounds, 0.5, "front"));
    const plain = { centre: [0, 0, 0] as [number, number, number], radius: 5 };
    expect(frameCamera(plain, 0.5, undefined, true)).toEqual(frameCamera(plain, 0.5));
  });

  it("places the camera in front of the creature, far enough to see all of it", () => {
    const cam = frameCamera({ centre: [0, 0, 0], radius: 2 }, 1);
    expect(cam.position[2]).toBeGreaterThan(2 / Math.sin((20 * Math.PI) / 180));
    expect(cam.target).toEqual([0, 0, 0]);
    expect(cam.position[1]).toBeCloseTo(0.6);
  });

  it("looks straight at each side of the creature from as far away", () => {
    const front = frameCamera({ centre: [1, 2, 3], radius: 2 }, 1, "front");
    const d = front.position[2] - 3;
    const at = (side: "back" | "left" | "right" | "top" | "bottom") =>
      frameCamera({ centre: [1, 2, 3], radius: 2 }, 1, side).position.map((x) => +x.toFixed(2));
    expect(front.position).toEqual([1, 2, 3 + d]);
    expect(at("back")).toEqual([1, 2, +(3 - d).toFixed(2)]);
    expect(at("left")).toEqual([+(1 - d).toFixed(2), 2, 3]);
    expect(at("right")).toEqual([+(1 + d).toFixed(2), 2, 3]);
    expect(at("top")).toEqual([1, +(2 + d).toFixed(2), 3]);
    expect(at("bottom")).toEqual([1, +(2 - d).toFixed(2), 3]);
  });

  it("orbits the camera for a view, keeping the front at the bottom when seen from above", () => {
    const bounds = { centre: [1, 2, 3] as [number, number, number], radius: 2 };
    const round = (v: number[]) => v.map((x) => +x.toFixed(2));
    for (const [view, side] of [
      [{ yaw: 0, pitch: 0 }, "front"],
      [{ yaw: 90, pitch: 0 }, "right"],
      [{ yaw: 180, pitch: 0 }, "back"],
      [{ yaw: -90, pitch: 0 }, "left"],
      [{ yaw: 0, pitch: 90 }, "top"],
    ] as const) {
      expect(round(frameCamera(bounds, 1, view).position)).toEqual(
        round(frameCamera(bounds, 1, side).position),
      );
    }
    expect(round(frameCamera(bounds, 1, { yaw: 0, pitch: 90 }).up)).toEqual([0, 0, -1]);
    expect(round(frameCamera(bounds, 1, { yaw: 30, pitch: 0 }).up)).toEqual([0, 1, 0]);
  });

  it("stands the camera where the creature places it, looking at the focus point", () => {
    const bounds = { centre: [1, 2, 3] as [number, number, number], radius: 2 };
    const round = (v: number[]) => v.map((x) => +x.toFixed(2) + 0);
    const own = (position: [number, number, number], up: [number, number, number]) =>
      frameCamera(bounds, 1, undefined, false, { position, up });
    const cam = own([1, 2, 15], [0, 1, 0]);
    expect(cam.position).toEqual([1, 2, 15]);
    expect(cam.target).toEqual([1, 2, 3]);
    expect(cam.up).toEqual([0, 1, 0]);
    // The turtle's up, made square to the way the camera looks: a tilted horizon.
    expect(round(own([1, 2, 15], [1, 1, 0]).up)).toEqual([0.71, 0.71, 0]);
    // Up along the way it looks says nothing, so the world's up is used.
    expect(round(own([1, 2, 15], [0, 0, 1]).up)).toEqual([0, 1, 0]);
    // A side or a view asked for comes first.
    expect(frameCamera(bounds, 1, "back", false, { position: [1, 2, 15], up: [0, 1, 0] })).toEqual(
      frameCamera(bounds, 1, "back"),
    );
    // A camera on the point it looks at looks nowhere: the creature is framed as usual.
    expect(own([1, 2, 3], [0, 1, 0])).toEqual(frameCamera(bounds, 1));
  });

  it("ramps backgrounds from the bottom up", () => {
    expect(backgroundRamp(undefined, 2)).toEqual([
      DEFAULT_BACKGROUND.bottom,
      DEFAULT_BACKGROUND.top,
    ]);
    const gradient = check("creature T\nbackground {\n  fill gradient(black, white)\n}\n");
    const ramp = backgroundRamp(buildBackground(gradient).fill, 3);
    expect(ramp.map((c) => Math.round(c[0] * 100) / 100)).toEqual([0, 0.5, 1]);
  });
});

describe("software renderer", () => {
  const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) =>
    Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

  it("draws a lit shape over the background", () => {
    const img = rasterize(shapes("colour red\nlay"), { width: 64, height: 64 });
    const [r, g, b, a] = pixel(img, 32, 32);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(40);
    expect(b).toBeLessThan(40);
    const corner = pixel(img, 0, 0);
    expect(corner.slice(0, 3)).toEqual(DEFAULT_BACKGROUND.top.map((c) => Math.round(c * 255)));
  });

  it("lights every side as the front is, the lights turning with the camera", () => {
    const ball = shapes("colour red\nlay");
    const brightness = (view: { yaw: number; pitch: number }) => {
      const img = rasterize(ball, { width: 48, height: 48, view });
      let sum = 0;
      for (let i = 0; i < img.data.length; i += 4) sum += img.data[i]!;
      return sum;
    };
    const front = brightness({ yaw: 0, pitch: 0 });
    for (const view of [
      { yaw: 180, pitch: 0 },
      { yaw: 90, pitch: 0 },
      { yaw: 0, pitch: -90 },
    ]) {
      expect(Math.abs(brightness(view) - front) / front).toBeLessThan(0.03);
    }
  });

  it("shows only the front of a see-through shape, as the app does, mirrored or not", () => {
    // A red ball at half alpha lets half the background's blue through, not a quarter: its back
    // isn't drawn as a second layer.
    const background = pixel(rasterize([], { width: 48, height: 48 }), 24, 24)[2]!;
    for (const body of [
      "colour hsv(0, 1, 1, 0.5)\nlay",
      "mirror x\ncolour hsv(0, 1, 1, 0.5)\nlay",
    ]) {
      const img = rasterize(shapes(body), { width: 48, height: 48 });
      expect(Math.abs(pixel(img, 24, 24)[2]! - background / 2)).toBeLessThanOrEqual(2);
    }
  });

  it("draws mirror images for symmetric creatures", () => {
    const img = rasterize(
      shapes("symmetric x {\n  yaw 40\n  forward 2\n  lay { grow (0.4, 0.4, 2) }\n}"),
      {
        width: 80,
        height: 80,
      },
    );
    for (let y = 0; y < 80; y += 7) {
      for (let x = 0; x < 40; x += 3) {
        const left = pixel(img, x, y);
        const right = pixel(img, 79 - x, y);
        // Lighting comes from one side, so only check that both sides have the creature or neither does.
        const isShape = (p: number[]) => p[0]! + p[1]! + p[2]! > 120;
        expect(isShape(left)).toBe(isShape(right));
      }
    }
  });

  it("uses a creature's background colour", () => {
    const r = check("creature T\nlay\nbackground {\n  fill blue\n}\n");
    const img = rasterize(build(r).shapes, {
      width: 16,
      height: 16,
      background: { type: "colour", h: 240, s: 1, v: 1, a: 1 },
    });
    expect(pixel(img, 0, 0)).toEqual([0, 0, 255, 255]);
  });
});

describe("textures in the software renderer", () => {
  it("blends a texture with the plain colour by how much of it is worn", () => {
    const at = (wear: number) =>
      rasterize(
        shapes(`colour hsv(200, 0.8, 0.9)\ntexture pattern(cells, 40, 3)\nwear ${wear}\nlay`),
        { width: 24, height: 24, supersample: 1 },
      ).data;
    const plain = rasterize(shapes("colour hsv(200, 0.8, 0.9)\nlay"), {
      width: 24,
      height: 24,
      supersample: 1,
    }).data;
    expect(at(0)).toEqual(plain);
    const full = at(1);
    const half = at(0.5);
    expect(full).not.toEqual(plain);
    // Half way, every pixel lies between the plain and the fully textured one.
    for (let i = 0; i < plain.length; i++) {
      expect(half[i]!).toBeGreaterThanOrEqual(Math.min(plain[i]!, full[i]!) - 1);
      expect(half[i]!).toBeLessThanOrEqual(Math.max(plain[i]!, full[i]!) + 1);
    }
  });

  it("draws textured shapes and pattern backgrounds", () => {
    const plain = rasterize(shapes("shape ball\nlay"), { width: 40, height: 30 });
    const textured = rasterize(
      shapes("texture pattern(cells, 40, 3, electric, metallic)\nshape ball\nlay"),
      { width: 40, height: 30 },
    );
    expect(textured.data).not.toEqual(plain.data);
    const r = check("creature T\nlay\nbackground {\n  fill pattern(aurora, 160, 12)\n}\n");
    const background = buildBackground(r).fill;
    const patterned = rasterize(build(r).shapes, { width: 40, height: 30, background });
    // A pattern isn't a ramp: its rows aren't each one colour.
    let mixedRows = 0;
    for (let y = 0; y < 30; y++) {
      const row = Array.from({ length: 40 }, (_, x) => patterned.data[(y * 40 + x) * 4]);
      if (new Set(row).size > 1) mixedRows++;
    }
    expect(mixedRows).toBeGreaterThan(5);
  });
});

describe("the floor in Build", () => {
  it("has squares 1 wide for most creatures, and others for very big and small ones", () => {
    expect([0.87, 1, 3, 10].map(squareSize)).toEqual([1, 1, 1, 1]);
    expect([11, 45, 90, 900].map(squareSize)).toEqual([2, 5, 10, 100]);
    expect([0.4, 0.2, 0.06].map(squareSize)).toEqual([0.5, 0.2, 0.1]);
  });

  it("lies under the creature, on whole squares", () => {
    const floor = new Floor();
    expect(floor.set(creatureBounds(shapes("lay { grow 3 }")))).toBe(1);
    const box = new Box3().setFromBufferAttribute(
      floor.lines.geometry.getAttribute("position") as never,
    );
    expect([box.min.y, box.max.y]).toEqual([-2, -2]);
    expect(box.max.x).toBeGreaterThan(1.5);
    floor.set(undefined);
    expect(floor.lines.visible).toBe(false);
  });
});
