import { FLUX, GROW } from "./growth.glsl";
import { LIGHT } from "./light.glsl";

const FULL_SCREEN = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

type Uniform = number | number[] | Float32Array | WebGLTexture;

/** A fragment shader that runs over the whole of what's bound. */
class Program {
  private readonly program: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation | null>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    fragment: string,
  ) {
    this.program = gl.createProgram();
    this.attach(gl.VERTEX_SHADER, FULL_SCREEN);
    this.attach(gl.FRAGMENT_SHADER, fragment);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS))
      throw new Error(`Frost: ${gl.getProgramInfoLog(this.program)}`);
  }

  run(uniforms: Record<string, Uniform>) {
    const { gl } = this;
    gl.useProgram(this.program);
    let unit = 0;
    for (const [name, value] of Object.entries(uniforms)) {
      const at = this.place(name);
      if (at === null) continue;
      if (value instanceof WebGLTexture) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(at, unit++);
      } else if (typeof value === "number") gl.uniform1f(at, value);
      else if (value instanceof Float32Array) gl.uniform4fv(at, value);
      else gl.uniform2fv(at, value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private attach(type: number, source: string) {
    const { gl } = this;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(`Frost: ${gl.getShaderInfoLog(shader)}`);
    gl.attachShader(this.program, shader);
  }

  private place(name: string) {
    let at = this.places.get(name);
    if (at === undefined) {
      at = this.gl.getUniformLocation(this.program, name);
      this.places.set(name, at);
    }
    return at;
  }
}

/** The graphics card with the frost's programs on it. */
export class GraphicsCard {
  readonly canvas = document.createElement("canvas");
  readonly gl: WebGL2RenderingContext;
  readonly flux: Program;
  readonly grow: Program;
  readonly light: Program;

  constructor() {
    const gl = this.canvas.getContext("webgl2", {
      antialias: false,
      powerPreference: "low-power",
    });
    if (!gl?.getExtension("EXT_color_buffer_float"))
      throw new Error("Frost: no WebGL2 with float targets");
    this.gl = gl;
    this.flux = new Program(gl, FLUX);
    this.grow = new Program(gl, GROW);
    this.light = new Program(gl, LIGHT);
  }

  texture(
    w: number,
    h: number,
    { data, mips }: { data?: Float32Array; mips?: boolean } = {},
  ) {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      w,
      h,
      0,
      gl.RGBA,
      gl.FLOAT,
      data ?? null,
    );
    const min = mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // Without its mips a mipmapped texture reads as empty.
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  }

  /** What a program draws into, one texture for each of its outputs. */
  target(textures: WebGLTexture[]) {
    const { gl } = this;
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    const slots = textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i);
    textures.forEach((texture, i) =>
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        slots[i]!,
        gl.TEXTURE_2D,
        texture,
        0,
      ),
    );
    gl.drawBuffers(slots);
    return buffer;
  }
}

let card: GraphicsCard | undefined;

/** One for all composers: a page only gets a few. Throws where there's none. */
export function graphicsCard() {
  if (!card || card.gl.isContextLost()) card = new GraphicsCard();
  return card;
}
