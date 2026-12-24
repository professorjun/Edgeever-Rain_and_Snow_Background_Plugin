import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CODROPS_FRAGMENT_SHADER,
  CODROPS_VERTEX_SHADER,
  CodropsRainEffect,
  OPTIMAL_RAIN_OPTIONS,
  RaindropSimulation,
} from "../src/codrops-rain";
import {
  DROP_ALPHA_DATA_URL,
  DROP_COLOR_DATA_URL,
  DROP_SHINE_DATA_URL,
} from "../src/codrops-sprites";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Codrops RainEffect simulation & shader contracts", () => {
  it("embeds original Codrops drop sprites and exact Demo 1 rain parameters", () => {
    expect(DROP_ALPHA_DATA_URL.startsWith("data:image/png;base64,")).toBe(true);
    expect(DROP_COLOR_DATA_URL.startsWith("data:image/png;base64,")).toBe(true);
    expect(DROP_SHINE_DATA_URL.startsWith("data:image/png;base64,")).toBe(true);
    expect(OPTIMAL_RAIN_OPTIONS.minR).toBe(20);
    expect(OPTIMAL_RAIN_OPTIONS.maxR).toBe(50);
    expect(OPTIMAL_RAIN_OPTIONS.dropletsRate).toBe(50);
    expect(OPTIMAL_RAIN_OPTIONS.collisionRadius).toBe(0.45);
  });

  it("merges colliding drops with area conservation clamped to maxR and clears droplet path", () => {
    const sim = new RaindropSimulation(1024, 768, 1, {
      rainChance: 0,
      dropletsRate: 10,
      autoShrink: false,
      trailRate: 0,
      maxR: 40,
      minR: 10,
    });

    const big = sim.createDrop({
      x: 200,
      y: 200,
      r: 36,
      momentum: 5,
      isNew: true,
    })!;
    const small = sim.createDrop({
      x: 210,
      y: 208,
      r: 25,
      momentum: 0,
      isNew: false,
    })!;
    sim.drops.push(big, small);

    let clearedCount = 0;
    let drawnCount = 0;
    sim.step(1.0, {
      onClearDroplets: () => {
        clearedCount++;
      },
      onDrawDrop: () => {
        drawnCount++;
      },
    });

    expect(sim.drops.length).toBe(1);
    expect(sim.drops[0]!.r).toBeLessThanOrEqual(40);
    expect(sim.drops[0]!.r).toBeGreaterThan(36);
    expect(clearedCount).toBeGreaterThanOrEqual(1);
    expect(drawnCount).toBe(1);
  });

  it("spawns trail droplets behind moving drops and removes out-of-bounds drops", () => {
    const sim = new RaindropSimulation(800, 600, 1, {
      rainChance: 0,
      dropletsRate: 0,
      autoShrink: false,
      trailRate: 2,
    });

    const runner = sim.createDrop({
      x: 150,
      y: 120,
      r: 26,
      momentum: 12,
      lastSpawn: 50,
      nextSpawn: 1,
    })!;
    const exiting = sim.createDrop({
      x: 300,
      y: 650,
      r: 18,
      momentum: 10,
      nextSpawn: 999,
    })!;
    sim.drops.push(runner, exiting);

    sim.step(1.0);

    // Exiting drop removed; runner spawned a trail drop and survived
    expect(sim.drops.some((d) => d === exiting)).toBe(false);
    expect(sim.drops.some((d) => d === runner)).toBe(true);
    expect(sim.drops.length).toBe(2);
  });

  it("contains authentic Codrops water.frag metaball refraction, shine, shadow, and parallax uniforms", () => {
    expect(CODROPS_VERTEX_SHADER).toContain("attribute vec2 a_position");
    expect(CODROPS_FRAGMENT_SHADER).toContain("uniform sampler2D u_waterMap");
    expect(CODROPS_FRAGMENT_SHADER).toContain("uniform sampler2D u_textureShine");
    expect(CODROPS_FRAGMENT_SHADER).toContain("uniform sampler2D u_textureFg");
    expect(CODROPS_FRAGMENT_SHADER).toContain("uniform sampler2D u_textureBg");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_alphaMultiply");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_alphaSubtract");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_parallaxFg");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_parallaxBg");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_minRefraction");
    expect(CODROPS_FRAGMENT_SHADER).toContain("u_refractionDelta");
  });

  it("starts, renders, cleans GPU handles on shader failure, and disposes cleanly", () => {
    const deletedShaders: object[] = [];
    const deletedPrograms: object[] = [];
    const deletedTextures: object[] = [];
    const deletedBuffers: object[] = [];
    let shaderCall = 0;
    let failFragment = false;

    const fakeGl = {
      VERTEX_SHADER: 1,
      FRAGMENT_SHADER: 2,
      ARRAY_BUFFER: 3,
      STATIC_DRAW: 4,
      TEXTURE_2D: 5,
      TEXTURE_WRAP_S: 6,
      TEXTURE_WRAP_T: 7,
      TEXTURE_MIN_FILTER: 8,
      TEXTURE_MAG_FILTER: 9,
      CLAMP_TO_EDGE: 10,
      LINEAR: 11,
      RGBA: 12,
      UNSIGNED_BYTE: 13,
      COMPILE_STATUS: 14,
      LINK_STATUS: 15,
      COLOR_BUFFER_BIT: 16,
      TRIANGLES: 17,
      FLOAT: 18,
      TEXTURE0: 19,
      TEXTURE2: 21,
      TEXTURE3: 22,
      createShader: () => ({ id: ++shaderCall }),
      shaderSource: () => {},
      compileShader: () => {},
      getShaderParameter: (sh: { id: number }) => !(failFragment && sh.id === 2),
      deleteShader: (sh: object) => deletedShaders.push(sh),
      createProgram: () => ({}),
      attachShader: () => {},
      linkProgram: () => {},
      getProgramParameter: () => true,
      deleteProgram: (p: object) => deletedPrograms.push(p),
      createBuffer: () => ({}),
      bindBuffer: () => {},
      bufferData: () => {},
      deleteBuffer: (b: object) => deletedBuffers.push(b),
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      enableVertexAttribArray: () => {},
      vertexAttribPointer: () => {},
      createTexture: () => ({}),
      activeTexture: () => {},
      bindTexture: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      deleteTexture: (t: object) => deletedTextures.push(t),
      useProgram: () => {},
      viewport: () => {},
      clearColor: () => {},
      clear: () => {},
      uniform1i: () => {},
      uniform1f: () => {},
      uniform2f: () => {},
      drawArrays: () => {},
      isContextLost: () => false,
    };

    const fake2d = {
      globalCompositeOperation: "source-over",
      globalAlpha: 1,
      fillStyle: "",
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
      clearRect: () => {},
      fillRect: () => {},
      drawImage: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
      save: () => {},
      restore: () => {},
    };

    const bodyChildren: Array<{ id: string; isConnected: boolean; remove: () => void }> = [];
    const makeCanvas = () => {
      const node = {
        id: "",
        width: 0,
        height: 0,
        isConnected: false,
        style: { cssText: "" },
        setAttribute: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        getContext: (kind: string) => (kind === "webgl" ? fakeGl : fake2d),
        remove: () => {
          const i = bodyChildren.indexOf(node);
          if (i >= 0) bodyChildren.splice(i, 1);
          node.isConnected = false;
        },
      };
      return node;
    };

    const fakeDoc = {
      visibilityState: "visible",
      documentElement: {
        getAttribute: () => null,
        classList: { contains: () => false },
      },
      body: {
        prepend: (el: ReturnType<typeof makeCanvas>) => {
          el.isConnected = true;
          bodyChildren.unshift(el);
        },
      },
      getElementById: () => null,
      createElement: () => makeCanvas(),
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as Document;

    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});

    // Case 1: shader failure cleans up vertex shader and mounts nothing
    failFragment = true;
    const failed = new CodropsRainEffect(fakeDoc, true, false);
    expect(failed.start()).toBe(false);
    expect(deletedShaders.length).toBeGreaterThanOrEqual(2);
    expect(bodyChildren.length).toBe(0);

    // Case 2: healthy lifecycle + disable disposes all GPU handles & canvas
    failFragment = false;
    deletedPrograms.length = 0;
    deletedTextures.length = 0;
    deletedBuffers.length = 0;
    const effect = new CodropsRainEffect(fakeDoc, true, false);
    expect(effect.start()).toBe(true);
    expect(bodyChildren.length).toBe(1);
    expect(bodyChildren[0]!.id).toBe("edgeever-liquid-glass-codrops-rain");

    effect.update(false, false);
    expect(bodyChildren.length).toBe(0);
    expect(deletedPrograms.length).toBe(1);
    expect(deletedTextures.length).toBe(4);
    expect(deletedBuffers.length).toBe(1);
  });
});
