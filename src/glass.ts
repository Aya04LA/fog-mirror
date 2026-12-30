import type { Drip } from './drips';
import { Steps, type Breath } from './fog-model';
import { FOG_HEIGHT, fogWidth, type Segment } from './geometry';
import { paintAtlas, STICKER_SIZE, type Sticker } from './stickers';
import { BLUR, COMPOSITE, CRYSTALS, MAX_SEGMENTS, SIMULATE, VERTEX } from './shaders';

interface Target { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }
export interface Look { frost: number; night: number; time: number; creep: number; stickers: readonly Sticker[] }
interface Program { handle: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }

/** Passes over the fog per frame at most, for pens that send many points. */
const MAX_PASSES = 8;
const BLUR_HEIGHT = 200;

/** WebGL2 renderer: owns the detailed fog map and draws the mirror. */
export class Glass {
  aspect = 1;
  private gl: WebGL2RenderingContext;
  private simulate: Program;
  private blur: Program;
  private composite: Program;
  private freeze: Program;
  private crystals: Target | null = null;
  private fog: [Target, Target] | null = null;
  private blurs: [Target, Target] | null = null;
  private video: WebGLTexture;
  private atlas: WebGLTexture;
  private secret: WebGLTexture;
  /** Show the hidden message immediately instead of waiting for breath. */
  reveal = false;
  private videoAspect = 16 / 9;
  private queue: Segment[] = [];
  private evaporated = new Steps();
  private crept = new Steps();
  private coords = new Float32Array(MAX_SEGMENTS * 4);
  private radii = new Float32Array(MAX_SEGMENTS);

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser does not support WebGL2.');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      throw new Error('This graphics card cannot render the fog (no float textures).');
    }
    this.gl = gl;
    this.simulate = this.program(SIMULATE);
    this.blur = this.program(BLUR);
    this.composite = this.program(COMPOSITE);
    this.freeze = this.program(CRYSTALS);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.video = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.video);
    this.sampling(gl.LINEAR_MIPMAP_LINEAR);
    this.atlas = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    // Premultiplied, so smaller mip levels don't pick up dark fringes.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, paintAtlas());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.sampling(gl.LINEAR_MIPMAP_LINEAR);
    this.secret = gl.createTexture()!;
    this.setSecret(null);
  }

  resize(cssWidth: number, cssHeight: number) {
    const gl = this.gl;
    // Past 1.5x the fog hides the difference and the fill cost is real.
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.max(1, Math.round(cssWidth * scale));
    this.canvas.height = Math.max(1, Math.round(cssHeight * scale));
    this.aspect = this.canvas.width / this.canvas.height;
    const width = fogWidth(this.aspect);
    if (this.fog?.[0].width === width) return;
    const next: [Target, Target] = [this.target(width, FOG_HEIGHT, true), this.target(width, FOG_HEIGHT, true)];
    if (this.fog) {
      // Carry drawings across the resize, unstretched: the middle stays in the middle, and
      // the outermost column continues into any new space.
      const old = this.fog[0];
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old.buffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, next[0].buffer);
      const shift = Math.round((width - old.width) / 2);
      const copy = (from: number, fromEnd: number, to: number, toEnd: number) =>
        gl.blitFramebuffer(from, 0, fromEnd, FOG_HEIGHT, to, 0, toEnd, FOG_HEIGHT, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      if (shift > 0) {
        copy(0, 1, 0, shift);
        copy(old.width - 1, old.width, shift + old.width, width);
        copy(0, old.width, shift, shift + old.width);
      } else copy(-shift, width - shift, 0, width);
      this.fog.forEach((t) => this.dispose(t));
    }
    this.fog = next;
    if (this.crystals) this.dispose(this.crystals);
    this.crystals = this.target(width, FOG_HEIGHT, false);
    gl.useProgram(this.freeze.handle);
    gl.uniform1f(this.freeze.at('aspect'), this.aspect);
    this.draw(this.crystals, []);
  }

  /** Cover the glass evenly, dropping any strokes not yet drawn. */
  fill(density: number) {
    this.queue.length = 0;
    if (!this.fog) return;
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fog[0].buffer);
    this.gl.clearBufferfv(this.gl.COLOR, 0, [density, 0, 0, 1]);
  }

  /** Fog won't settle where the mask is white. Null removes the message. */
  setSecret(mask: HTMLCanvasElement | null) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.secret);
    if (mask) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.sampling(gl.LINEAR);
  }

  /** Upload a new camera frame and refresh its blurred copy. */
  setImage(source: HTMLVideoElement | HTMLCanvasElement, width: number, height: number) {
    const gl = this.gl;
    this.videoAspect = width / height;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.video);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);

    const w = Math.round(BLUR_HEIGHT * this.videoAspect);
    if (this.blurs?.[0].width !== w) {
      this.blurs?.forEach((t) => this.dispose(t));
      this.blurs = [this.target(w, BLUR_HEIGHT, false), this.target(w, BLUR_HEIGHT, false)];
    }
    const [a, b] = this.blurs!;
    gl.useProgram(this.blur.handle);
    gl.uniform1f(this.blur.at('lod'), Math.max(0, Math.log2(height / BLUR_HEIGHT)));
    gl.uniform2f(this.blur.at('stride'), 1.6 / w, 0);
    this.draw(a, [this.video]);
    gl.uniform1f(this.blur.at('lod'), 0);
    gl.uniform2f(this.blur.at('stride'), 0, 1.6 / BLUR_HEIGHT);
    this.draw(b, [a.texture]);
  }

  wipe(segments: Segment[]) { this.queue.push(...segments); }

  render(evaporation: number, breath: Breath | null, drips: readonly Drip[], look: Look) {
    if (!this.fog || !this.blurs || !this.crystals) return;
    const gl = this.gl;
    this.advance(this.evaporated.take(evaporation), this.crept.take(look.creep), breath);
    for (let pass = 1; pass < MAX_PASSES && this.queue.length; pass++) this.advance(0, 0, null);

    const out = this.composite;
    const visible = drips.filter((d) => d.delay <= 0);
    gl.useProgram(out.handle);
    gl.uniform1i(out.at('video'), 0);
    gl.uniform1i(out.at('blurred'), 1);
    gl.uniform1i(out.at('fogMap'), 2);
    gl.uniform1i(out.at('atlas'), 3);
    gl.uniform1i(out.at('crystals'), 4);
    gl.uniform1f(out.at('frost'), look.frost);
    gl.uniform1f(out.at('night'), look.night);
    gl.uniform1f(out.at('time'), look.time);
    gl.uniform1f(out.at('stickerSize'), STICKER_SIZE);
    gl.uniform1f(out.at('pixel'), 1 / this.canvas.height);
    gl.uniform1i(out.at('stickerCount'), look.stickers.length);
    if (look.stickers.length) {
      gl.uniform4fv(out.at('stickers'), look.stickers.flatMap((s) => [s.x, s.y, s.scale, s.art]));
      gl.uniform2fv(out.at('turns'), look.stickers.flatMap((s) => [Math.cos(s.angle), Math.sin(s.angle)]));
    }
    gl.uniform2f(out.at('texel'), 1.5 / this.fog[0].width, 1.5 / FOG_HEIGHT);
    gl.uniform1f(out.at('aspect'), this.aspect);
    gl.uniform1f(out.at('videoAspect'), this.videoAspect);
    gl.uniform1i(out.at('dropCount'), visible.length);
    if (visible.length) gl.uniform4fv(out.at('drops'), visible.flatMap((d) => [d.x, d.y, d.r * 1.25, 0]));
    this.draw(null, [this.video, this.blurs[1].texture, this.fog[0].texture, this.atlas, this.crystals.texture]);
  }

  /** One step of the fog simulation, with as many strokes as fit. */
  private advance(evaporation: number, creep: number, breath: Breath | null) {
    if (!this.fog) return;
    const gl = this.gl;
    const batch = this.queue.splice(0, MAX_SEGMENTS);
    batch.forEach((s, i) => {
      this.coords.set([s.x0, s.y0, s.x1, s.y1], i * 4);
      this.radii[i] = s.r;
    });
    const sim = this.simulate;
    gl.useProgram(sim.handle);
    gl.uniform1i(sim.at('prev'), 0);
    gl.uniform1i(sim.at('secret'), 1);
    gl.uniform1f(sim.at('reveal'), this.reveal ? 1 : 0);
    gl.uniform1f(sim.at('aspect'), this.aspect);
    gl.uniform1f(sim.at('evaporation'), evaporation);
    gl.uniform1f(sim.at('creep'), creep);
    gl.uniform4f(sim.at('breath'), breath?.x ?? 0, breath?.y ?? 0, breath?.radius ?? 1, breath?.amount ?? 0);
    gl.uniform1i(sim.at('segmentCount'), batch.length);
    gl.uniform4fv(sim.at('segments'), this.coords);
    gl.uniform1fv(sim.at('radii'), this.radii);
    this.draw(this.fog[1], [this.fog[0].texture, this.secret]);
    this.fog.reverse();
  }

  private draw(target: Target | null, textures: WebGLTexture[]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.buffer ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    textures.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private target(width: number, height: number, float: boolean): Target {
    const gl = this.gl;
    const texture = gl.createTexture()!;
    // Half floats matter: slow evaporation is under 1/255 per frame and would
    // round to nothing in an 8-bit texture, so the fog would never clear.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, float ? gl.RGBA16F : gl.RGBA8, width, height);
    this.sampling(gl.LINEAR);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    return { texture, buffer, width, height };
  }

  private dispose(t: Target) {
    this.gl.deleteTexture(t.texture);
    this.gl.deleteFramebuffer(t.buffer);
  }

  private sampling(min: number) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private program(fragment: string): Program {
    const gl = this.gl;
    const handle = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`Shader failed to compile: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(handle, shader);
    }
    gl.bindAttribLocation(handle, 0, 'pos');
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(`Shader failed to link: ${gl.getProgramInfoLog(handle)}`);
    }
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      handle,
      at: (name) => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(handle, name));
        return cache.get(name)!;
      },
    };
  }
}
