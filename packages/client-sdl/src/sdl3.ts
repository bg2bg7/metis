import { CString, dlopen, FFIType, ptr, type Pointer } from "bun:ffi";
import { resolveLibPath } from "./platform";

export const SDL_INIT_VIDEO = 0x00000020;
export const SDL_WINDOW_FULLSCREEN = 0x0000000000000001n;
export const SDL_WINDOW_RESIZABLE = 0x0000000000000020n;
export const SDL_BLENDMODE_BLEND = 0x00000001;
export const SDL_SCALEMODE_NEAREST = 0;

// SDL3 event type constants (from /usr/include/SDL3/SDL_events.h)
export const SDL_EVENT_QUIT = 0x100;
export const SDL_EVENT_WINDOW_RESIZED = 0x206;
export const SDL_EVENT_KEY_DOWN = 0x300;
export const SDL_EVENT_KEY_UP = 0x301;
export const SDL_EVENT_TEXT_INPUT = 0x303;
export const SDL_EVENT_MOUSE_MOTION = 0x400;
export const SDL_EVENT_MOUSE_BUTTON_DOWN = 0x401;
export const SDL_EVENT_MOUSE_BUTTON_UP = 0x402;
export const SDL_EVENT_MOUSE_WHEEL = 0x403;

// Common SDL3 Keycodes
export const SDLK_BACKSPACE = 0x00000008;
export const SDLK_TAB = 0x00000009;
export const SDLK_RETURN = 0x0000000d;
export const SDLK_ESCAPE = 0x0000001b;
export const SDLK_SPACE = 0x00000020;
export const SDLK_COMMA = 0x0000002c;
export const SDLK_PERIOD = 0x0000002e;
export const SDLK_SLASH = 0x0000002f;
export const SDLK_QUESTION = 0x0000003f;
export const SDLK_DELETE = 0x0000007f;
export const SDLK_A = 0x00000061;
export const SDLK_B = 0x00000062;
export const SDLK_C = 0x00000063;
export const SDLK_D = 0x00000064;
export const SDLK_E = 0x00000065;
export const SDLK_F = 0x00000066;
export const SDLK_G = 0x00000067;
export const SDLK_H = 0x00000068;
export const SDLK_I = 0x00000069;
export const SDLK_J = 0x0000006a;
export const SDLK_K = 0x0000006b;
export const SDLK_L = 0x0000006c;
export const SDLK_M = 0x0000006d;
export const SDLK_N = 0x0000006e;
export const SDLK_O = 0x0000006f;
export const SDLK_P = 0x00000070;
export const SDLK_Q = 0x00000071;
export const SDLK_R = 0x00000072;
export const SDLK_S = 0x00000073;
export const SDLK_T = 0x00000074;
export const SDLK_U = 0x00000075;
export const SDLK_V = 0x00000076;
export const SDLK_W = 0x00000077;
export const SDLK_X = 0x00000078;
export const SDLK_Y = 0x00000079;
export const SDLK_Z = 0x0000007a;
export const SDLK_F1 = 0x4000003a;
export const SDLK_F2 = 0x4000003b;
export const SDLK_F3 = 0x4000003c;
export const SDLK_F4 = 0x4000003d;
export const SDLK_F5 = 0x4000003e;
export const SDLK_F6 = 0x4000003f;
export const SDLK_F9 = 0x40000042;
export const SDLK_F10 = 0x40000043;
export const SDLK_F11 = 0x40000044;
export const SDLK_HOME = 0x4000004a;
export const SDLK_END = 0x4000004d;
export const SDLK_RIGHT = 0x4000004f;
export const SDLK_LEFT = 0x40000050;
export const SDLK_DOWN = 0x40000051;
export const SDLK_UP = 0x40000052;
export const SDLK_LCTRL = 0x400000e0;
export const SDLK_LSHIFT = 0x400000e1;
export const SDLK_RCTRL = 0x400000e4;
export const SDLK_RSHIFT = 0x400000e5;

export type SdlEvent =
  | { readonly type: "quit" }
  | { readonly type: "window_resized"; readonly width: number; readonly height: number }
  | { readonly type: "key_down"; readonly key: number; readonly repeat: boolean }
  | { readonly type: "key_up"; readonly key: number }
  | { readonly type: "text_input"; readonly text: string }
  | { readonly type: "mouse_motion"; readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly buttons: number }
  | { readonly type: "mouse_down"; readonly button: number; readonly x: number; readonly y: number }
  | { readonly type: "mouse_up"; readonly button: number; readonly x: number; readonly y: number }
  | { readonly type: "mouse_wheel"; readonly y: number; readonly mouseX: number; readonly mouseY: number };

const sdlLib = dlopen(resolveLibPath("SDL3"), {
  SDL_Init: { args: [FFIType.u32], returns: FFIType.bool },
  SDL_Quit: { args: [], returns: FFIType.void },
  SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
  SDL_GetError: { args: [], returns: FFIType.cstring },
  SDL_CreateWindowAndRenderer: {
    args: [FFIType.cstring, FFIType.i32, FFIType.i32, FFIType.u64, FFIType.ptr, FFIType.ptr],
    returns: FFIType.bool,
  },
  SDL_DestroyRenderer: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_DestroyWindow: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_SetRenderDrawColor: {
    args: [FFIType.ptr, FFIType.u8, FFIType.u8, FFIType.u8, FFIType.u8],
    returns: FFIType.bool,
  },
  SDL_SetRenderDrawBlendMode: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.bool },
  SDL_RenderClear: { args: [FFIType.ptr], returns: FFIType.bool },
  SDL_RenderPresent: { args: [FFIType.ptr], returns: FFIType.bool },
  SDL_RenderFillRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_RenderRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_RenderLine: {
    args: [FFIType.ptr, FFIType.f32, FFIType.f32, FFIType.f32, FFIType.f32],
    returns: FFIType.bool,
  },
  SDL_SetRenderClipRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_SetRenderScale: { args: [FFIType.ptr, FFIType.f32, FFIType.f32], returns: FFIType.bool },
  SDL_RenderTexture: {
    args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
    returns: FFIType.bool,
  },
  SDL_SetTextureColorMod: {
    args: [FFIType.ptr, FFIType.u8, FFIType.u8, FFIType.u8],
    returns: FFIType.bool,
  },
  SDL_SetTextureAlphaMod: { args: [FFIType.ptr, FFIType.u8], returns: FFIType.bool },
  SDL_SetTextureScaleMode: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.bool },
  SDL_GetTextureSize: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_DestroyTexture: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_CreateTextureFromSurface: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  SDL_DestroySurface: { args: [FFIType.ptr], returns: FFIType.void },
  SDL_PollEvent: { args: [FFIType.ptr], returns: FFIType.bool },
  SDL_GetWindowSize: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
  SDL_SetWindowFullscreen: { args: [FFIType.ptr, FFIType.bool], returns: FFIType.bool },
  SDL_StartTextInput: { args: [FFIType.ptr], returns: FFIType.bool },
  SDL_StopTextInput: { args: [FFIType.ptr], returns: FFIType.bool },
});

const imgLib = dlopen(resolveLibPath("SDL3_image"), {
  IMG_LoadTexture: { args: [FFIType.ptr, FFIType.cstring], returns: FFIType.ptr },
});

const ttfLib = dlopen(resolveLibPath("SDL3_ttf"), {
  TTF_Init: { args: [], returns: FFIType.bool },
  TTF_Quit: { args: [], returns: FFIType.void },
  TTF_OpenFont: { args: [FFIType.cstring, FFIType.f32], returns: FFIType.ptr },
  TTF_CloseFont: { args: [FFIType.ptr], returns: FFIType.void },
  TTF_RenderText_Blended: {
    args: [FFIType.ptr, FFIType.cstring, FFIType.u64, FFIType.u32],
    returns: FFIType.ptr,
  },
  TTF_GetStringSize: {
    args: [FFIType.ptr, FFIType.cstring, FFIType.u64, FFIType.ptr, FFIType.ptr],
    returns: FFIType.bool,
  },
});

// Reusable scratch buffers to avoid per-frame allocations
const eventBuf = new Uint8Array(128);
const eventView = new DataView(eventBuf.buffer);
const srcRectBuf = new Float32Array(4);
const dstRectBuf = new Float32Array(4);
const clipRectBuf = new Int32Array(4);
const sizeWBuf = new Float32Array(1);
const sizeHBuf = new Float32Array(1);
const measureWBuf = new Int32Array(1);
const measureHBuf = new Int32Array(1);

function cstr(s: string): Uint8Array {
  return Buffer.from(`${s}\0`, "utf8");
}

/**
 * Overrides an SDL hint for this process. Needed by `--selftest`: SDL snapshots `SDL_*`
 * environment variables when the library loads, which has already happened by the time the
 * compiled binary parses its arguments.
 */
export function setSdlHint(name: string, value: string): void {
  sdlLib.symbols.SDL_SetHint(cstr(name), cstr(value));
}

export function packColor(r: number, g: number, b: number, a = 255): number {
  return ((r & 0xff) | ((g & 0xff) << 8) | ((b & 0xff) << 16) | ((a & 0xff) << 24)) >>> 0;
}

export type FontVariant = "small" | "body" | "heading" | "title";

const FONT_SIZES: Record<FontVariant, number> = {
  small: 12,
  body: 14,
  heading: 17,
  title: 22,
};

export class Sdl3Context {
  readonly window: Pointer;
  readonly renderer: Pointer;
  font: Pointer | null;
  private readonly fontPath: string | null;
  private fonts: Partial<Record<FontVariant, Pointer>>;
  private fullscreen: boolean;
  private uiScale: number;

  private constructor(
    window: Pointer,
    renderer: Pointer,
    fontPath: string | null,
    font: Pointer | null,
    fonts: Partial<Record<FontVariant, Pointer>>,
    fullscreen: boolean,
    uiScale: number,
  ) {
    this.window = window;
    this.renderer = renderer;
    this.fontPath = fontPath;
    this.font = font;
    this.fonts = fonts;
    this.fullscreen = fullscreen;
    this.uiScale = uiScale;
  }

  private static openFontsForScale(
    fontPath: string | null,
    uiScale: number,
  ): Partial<Record<FontVariant, Pointer>> {
    const fonts: Partial<Record<FontVariant, Pointer>> = {};
    if (!fontPath) return fonts;
    for (const [variant, baseSize] of Object.entries(FONT_SIZES) as Array<[FontVariant, number]>) {
      const scaledSize = Math.max(8, Math.round(baseSize * uiScale));
      const opened = (ttfLib.symbols.TTF_OpenFont(cstr(fontPath), scaledSize) as Pointer | null) ?? null;
      if (opened) fonts[variant] = opened;
    }
    return fonts;
  }

  static create(
    title: string,
    width: number,
    height: number,
    fontPath: string | null,
    opts?: { readonly fullscreen?: boolean; readonly uiScale?: number },
  ): Sdl3Context {
    if (!sdlLib.symbols.SDL_Init(SDL_INIT_VIDEO)) {
      throw new Error(`SDL_Init failed: ${sdlLib.symbols.SDL_GetError()}`);
    }
    ttfLib.symbols.TTF_Init();

    const startFullscreen = Boolean(opts?.fullscreen);
    const initialScale = Math.max(0.75, Math.min(2.0, opts?.uiScale ?? 1.0));
    const flags = SDL_WINDOW_RESIZABLE | (startFullscreen ? SDL_WINDOW_FULLSCREEN : 0n);

    const winOut = new BigUint64Array(1);
    const renOut = new BigUint64Array(1);
    const ok = sdlLib.symbols.SDL_CreateWindowAndRenderer(
      cstr(title),
      width,
      height,
      flags,
      ptr(winOut),
      ptr(renOut),
    );
    if (!ok) {
      throw new Error(`SDL_CreateWindowAndRenderer failed: ${sdlLib.symbols.SDL_GetError()}`);
    }

    const window = Number(winOut[0]) as unknown as Pointer;
    const renderer = Number(renOut[0]) as unknown as Pointer;
    sdlLib.symbols.SDL_SetRenderDrawBlendMode(renderer, SDL_BLENDMODE_BLEND);

    const fonts = Sdl3Context.openFontsForScale(fontPath, initialScale);
    const font = fonts.body ?? null;

    return new Sdl3Context(window, renderer, fontPath, font, fonts, startFullscreen, initialScale);
  }

  getWindowSize(): { readonly w: number; readonly h: number } {
    measureWBuf[0] = 0;
    measureHBuf[0] = 0;
    sdlLib.symbols.SDL_GetWindowSize(this.window, ptr(measureWBuf), ptr(measureHBuf));
    return { w: Math.max(1, measureWBuf[0]!), h: Math.max(1, measureHBuf[0]!) };
  }

  isFullscreen(): boolean {
    return this.fullscreen;
  }

  setFullscreen(fullscreen: boolean): boolean {
    const ok = sdlLib.symbols.SDL_SetWindowFullscreen(this.window, fullscreen);
    if (ok) this.fullscreen = fullscreen;
    return ok;
  }

  setRenderScale(scale: number): void {
    const s = Math.max(0.25, Math.min(4.0, scale));
    sdlLib.symbols.SDL_SetRenderScale(this.renderer, s, s);
  }

  getUiScale(): number {
    return this.uiScale;
  }

  setUiScale(scale: number): boolean {
    const next = Math.max(0.75, Math.min(2.0, Math.round(scale * 20) / 20));
    if (Math.abs(next - this.uiScale) < 0.001) return false;
    const closed = new Set<Pointer>();
    for (const f of Object.values(this.fonts)) {
      if (f && !closed.has(f)) {
        closed.add(f);
        ttfLib.symbols.TTF_CloseFont(f);
      }
    }
    this.uiScale = next;
    this.fonts = Sdl3Context.openFontsForScale(this.fontPath, next);
    this.font = this.fonts.body ?? null;
    return true;
  }

  setDrawColor(r: number, g: number, b: number, a = 255): void {
    sdlLib.symbols.SDL_SetRenderDrawColor(this.renderer, r, g, b, a);
  }

  clear(): void {
    sdlLib.symbols.SDL_RenderClear(this.renderer);
  }

  present(): void {
    sdlLib.symbols.SDL_RenderPresent(this.renderer);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    dstRectBuf[0] = x;
    dstRectBuf[1] = y;
    dstRectBuf[2] = w;
    dstRectBuf[3] = h;
    sdlLib.symbols.SDL_RenderFillRect(this.renderer, ptr(dstRectBuf));
  }

  drawRect(x: number, y: number, w: number, h: number): void {
    dstRectBuf[0] = x;
    dstRectBuf[1] = y;
    dstRectBuf[2] = w;
    dstRectBuf[3] = h;
    sdlLib.symbols.SDL_RenderRect(this.renderer, ptr(dstRectBuf));
  }

  drawLine(x1: number, y1: number, x2: number, y2: number): void {
    sdlLib.symbols.SDL_RenderLine(this.renderer, x1, y1, x2, y2);
  }

  setClipRect(x: number, y: number, w: number, h: number): void {
    clipRectBuf[0] = Math.floor(x);
    clipRectBuf[1] = Math.floor(y);
    clipRectBuf[2] = Math.floor(w);
    clipRectBuf[3] = Math.floor(h);
    sdlLib.symbols.SDL_SetRenderClipRect(this.renderer, ptr(clipRectBuf));
  }

  clearClipRect(): void {
    sdlLib.symbols.SDL_SetRenderClipRect(this.renderer, null);
  }

  loadTexture(pngPath: string): Pointer | null {
    const tex = (imgLib.symbols.IMG_LoadTexture(this.renderer, cstr(pngPath)) as Pointer | null) ?? null;
    if (tex) {
      // Nearest-neighbor prevents GPU bilinear filtering from bleeding 1px green
      // sprite-sheet borders or transparent-black hex edges at fractional zoom/pan.
      sdlLib.symbols.SDL_SetTextureScaleMode(tex, SDL_SCALEMODE_NEAREST);
    }
    return tex;
  }

  destroyTexture(tex: Pointer): void {
    sdlLib.symbols.SDL_DestroyTexture(tex);
  }

  setTextureColorMod(tex: Pointer, r: number, g: number, b: number): void {
    sdlLib.symbols.SDL_SetTextureColorMod(tex, r, g, b);
  }

  setTextureAlphaMod(tex: Pointer, a: number): void {
    sdlLib.symbols.SDL_SetTextureAlphaMod(tex, a);
  }

  drawTexture(
    tex: Pointer,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void {
    // Tiny source-rect inset prevents GPU NEAREST UV interpolation from landing on
    // the 1px bright-green Freeciv sprite-sheet cell borders at fractional zoom/pan.
    const insetX = sw > 2 ? 0.02 : 0;
    const insetY = sh > 2 ? 0.02 : 0;
    srcRectBuf[0] = sx + insetX;
    srcRectBuf[1] = sy + insetY;
    srcRectBuf[2] = sw - insetX * 2;
    srcRectBuf[3] = sh - insetY * 2;
    dstRectBuf[0] = dx;
    dstRectBuf[1] = dy;
    dstRectBuf[2] = dw;
    dstRectBuf[3] = dh;
    sdlLib.symbols.SDL_RenderTexture(this.renderer, tex, ptr(srcRectBuf), ptr(dstRectBuf));
  }

  drawFullTexture(tex: Pointer, dx: number, dy: number, dw: number, dh: number): void {
    dstRectBuf[0] = dx;
    dstRectBuf[1] = dy;
    dstRectBuf[2] = dw;
    dstRectBuf[3] = dh;
    sdlLib.symbols.SDL_RenderTexture(this.renderer, tex, null, ptr(dstRectBuf));
  }

  measureText(text: string, variant: FontVariant = "body"): { readonly w: number; readonly h: number } {
    if (!text) return { w: 0, h: FONT_SIZES[variant] + 3 };
    const activeFont = this.fonts[variant] ?? this.font;
    if (!activeFont) {
      const sz = FONT_SIZES[variant];
      return { w: Math.ceil(text.length * sz * 0.62), h: sz + 3 };
    }
    measureWBuf[0] = 0;
    measureHBuf[0] = 0;
    const ok = ttfLib.symbols.TTF_GetStringSize(
      activeFont,
      cstr(text),
      0n,
      ptr(measureWBuf),
      ptr(measureHBuf),
    );
    if (!ok) {
      const sz = FONT_SIZES[variant];
      return { w: Math.ceil(text.length * sz * 0.62), h: sz + 3 };
    }
    return {
      w: Math.ceil(measureWBuf[0]! / this.uiScale),
      h: Math.ceil(measureHBuf[0]! / this.uiScale),
    };
  }

  createTextTexture(
    text: string,
    r: number,
    g: number,
    b: number,
    a = 255,
    variant: FontVariant = "body",
  ): { tex: Pointer; w: number; h: number } | null {
    const activeFont = this.fonts[variant] ?? this.font;
    if (!activeFont || !text) return null;
    const surf = ttfLib.symbols.TTF_RenderText_Blended(activeFont, cstr(text), 0n, packColor(r, g, b, a));
    if (!surf) return null;
    const tex = sdlLib.symbols.SDL_CreateTextureFromSurface(this.renderer, surf) as Pointer | null;
    sdlLib.symbols.SDL_DestroySurface(surf);
    if (!tex) return null;
    sdlLib.symbols.SDL_GetTextureSize(tex, ptr(sizeWBuf), ptr(sizeHBuf));
    return { tex, w: sizeWBuf[0]! / this.uiScale, h: sizeHBuf[0]! / this.uiScale };
  }

  pollEvents(): SdlEvent[] {
    const out: SdlEvent[] = [];
    while (sdlLib.symbols.SDL_PollEvent(ptr(eventBuf))) {
      const type = eventView.getUint32(0, true);
      switch (type) {
        case SDL_EVENT_QUIT:
          out.push({ type: "quit" });
          break;
        case SDL_EVENT_WINDOW_RESIZED:
          out.push({
            type: "window_resized",
            width: eventView.getInt32(20, true),
            height: eventView.getInt32(24, true),
          });
          break;
        case SDL_EVENT_KEY_DOWN:
          out.push({
            type: "key_down",
            key: eventView.getUint32(28, true),
            repeat: eventView.getUint8(37) !== 0,
          });
          break;
        case SDL_EVENT_KEY_UP:
          out.push({
            type: "key_up",
            key: eventView.getUint32(28, true),
          });
          break;
        case SDL_EVENT_TEXT_INPUT: {
          const textPtr = Number(eventView.getBigUint64(24, true)) as unknown as Pointer;
          if (textPtr) {
            out.push({ type: "text_input", text: new CString(textPtr).toString() });
          }
          break;
        }
        case SDL_EVENT_MOUSE_MOTION:
          out.push({
            type: "mouse_motion",
            buttons: eventView.getUint32(24, true),
            x: eventView.getFloat32(28, true),
            y: eventView.getFloat32(32, true),
            dx: eventView.getFloat32(36, true),
            dy: eventView.getFloat32(40, true),
          });
          break;
        case SDL_EVENT_MOUSE_BUTTON_DOWN:
          out.push({
            type: "mouse_down",
            button: eventView.getUint8(24),
            x: eventView.getFloat32(28, true),
            y: eventView.getFloat32(32, true),
          });
          break;
        case SDL_EVENT_MOUSE_BUTTON_UP:
          out.push({
            type: "mouse_up",
            button: eventView.getUint8(24),
            x: eventView.getFloat32(28, true),
            y: eventView.getFloat32(32, true),
          });
          break;
        case SDL_EVENT_MOUSE_WHEEL:
          out.push({
            type: "mouse_wheel",
            y: eventView.getFloat32(28, true),
            mouseX: eventView.getFloat32(36, true),
            mouseY: eventView.getFloat32(40, true),
          });
          break;
      }
    }
    return out;
  }

  startTextInput(): void {
    sdlLib.symbols.SDL_StartTextInput(this.window);
  }

  stopTextInput(): void {
    sdlLib.symbols.SDL_StopTextInput(this.window);
  }

  destroy(): void {
    const closed = new Set<Pointer>();
    for (const f of Object.values(this.fonts)) {
      if (f && !closed.has(f)) {
        closed.add(f);
        ttfLib.symbols.TTF_CloseFont(f);
      }
    }
    if (this.font && !closed.has(this.font)) {
      ttfLib.symbols.TTF_CloseFont(this.font);
    }
    sdlLib.symbols.SDL_DestroyRenderer(this.renderer);
    sdlLib.symbols.SDL_DestroyWindow(this.window);
    ttfLib.symbols.TTF_Quit();
    sdlLib.symbols.SDL_Quit();
  }
}
