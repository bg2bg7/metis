import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { dlopen, FFIType, type Pointer } from "bun:ffi";

export type SoundEffectId =
  | "order"
  | "combat"
  | "explosion"
  | "complete"
  | "fanfare"
  | "tech"
  | "turn"
  | "error"
  | "diplomacy"
  | "war"
  | "wonder"
  | "city_founded"
  | "city_captured"
  | "promotion";

const SOUND_FILES: Record<SoundEffectId, string> = {
  order: "foot3.ogg",
  combat: "SmlExpl.ogg",
  explosion: "LrgExpl.ogg",
  complete: "complete.ogg",
  fanfare: "fanfare.ogg",
  tech: "fanfarehappy.ogg",
  turn: "wakeup.ogg",
  error: "illegal.ogg",
  diplomacy: "wakeup.ogg",
  war: "LrgExpl.ogg",
  wonder: "fanfare.ogg",
  city_founded: "fanfarehappy.ogg",
  city_captured: "LrgExpl.ogg",
  promotion: "complete.ogg",
};

const SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK = 0xffffffff;

interface MixSymbols {
  MIX_Init: () => boolean;
  MIX_Quit: () => void;
  MIX_CreateMixerDevice: (devid: number, spec: Pointer | null) => Pointer | null;
  MIX_DestroyMixer: (mixer: Pointer) => void;
  MIX_LoadAudio: (mixer: Pointer, path: Uint8Array, predecode: boolean) => Pointer | null;
  MIX_DestroyAudio: (audio: Pointer) => void;
  MIX_PlayAudio: (mixer: Pointer, audio: Pointer) => boolean;
  MIX_SetMixerGain: (mixer: Pointer, gain: number) => boolean;
}

function cstr(s: string): Uint8Array {
  return Buffer.from(`${s}\0`, "utf8");
}

function clampGain(v: number): number {
  if (!Number.isFinite(v)) return 0.8;
  return Math.max(0, Math.min(1, Math.round(v * 100) / 100));
}

/**
 * Optional SDL3_mixer 3.x sound effects manager.
 * Gracefully degrades to a silent no-op in headless/dummy environments or when
 * `libSDL3_mixer.so.0` / audio hardware is unavailable.
 */
export class AudioManager {
  private readonly symbols: MixSymbols | null;
  private readonly mixer: Pointer | null;
  private readonly sounds = new Map<SoundEffectId, Pointer>();
  private enabled = true;
  private volume = 0.8;
  private destroyed = false;

  private constructor(symbols: MixSymbols | null, mixer: Pointer | null) {
    this.symbols = symbols;
    this.mixer = mixer;
  }

  static createNoop(): AudioManager {
    return new AudioManager(null, null);
  }

  static create(soundsDir: string): AudioManager {
    // Skip opening audio hardware under headless test drivers
    if (process.env.SDL_VIDEO_DRIVER === "dummy" || process.env.SDL_AUDIODRIVER === "dummy") {
      return AudioManager.createNoop();
    }
    try {
      const lib = dlopen("libSDL3_mixer.so.0", {
        MIX_Init: { args: [], returns: FFIType.bool },
        MIX_Quit: { args: [], returns: FFIType.void },
        MIX_CreateMixerDevice: { args: [FFIType.u32, FFIType.ptr], returns: FFIType.ptr },
        MIX_DestroyMixer: { args: [FFIType.ptr], returns: FFIType.void },
        MIX_LoadAudio: { args: [FFIType.ptr, FFIType.cstring, FFIType.bool], returns: FFIType.ptr },
        MIX_DestroyAudio: { args: [FFIType.ptr], returns: FFIType.void },
        MIX_PlayAudio: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.bool },
        MIX_SetMixerGain: { args: [FFIType.ptr, FFIType.f32], returns: FFIType.bool },
      });
      const sym = lib.symbols as unknown as MixSymbols;
      if (!sym.MIX_Init()) {
        return AudioManager.createNoop();
      }
      const mixer = sym.MIX_CreateMixerDevice(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, null);
      if (!mixer) {
        sym.MIX_Quit();
        return AudioManager.createNoop();
      }
      const mgr = new AudioManager(sym, mixer);
      mgr.applyGain();
      const loadedByFile = new Map<string, Pointer>();
      for (const [id, file] of Object.entries(SOUND_FILES) as Array<[SoundEffectId, string]>) {
        let audio = loadedByFile.get(file);
        if (!audio) {
          const fullPath = resolve(soundsDir, file);
          if (!existsSync(fullPath)) continue;
          const loaded = sym.MIX_LoadAudio(mixer, cstr(fullPath), true);
          if (!loaded) continue;
          audio = loaded;
          loadedByFile.set(file, audio);
        }
        mgr.sounds.set(id, audio);
      }
      return mgr;
    } catch {
      return AudioManager.createNoop();
    }
  }

  isAvailable(): boolean {
    return this.mixer !== null && !this.destroyed;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyGain();
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(volume: number): void {
    this.volume = clampGain(volume);
    this.applyGain();
  }

  private applyGain(): void {
    if (!this.symbols || !this.mixer || this.destroyed) return;
    this.symbols.MIX_SetMixerGain(this.mixer, this.enabled ? this.volume : 0);
  }

  play(sfx: SoundEffectId): boolean {
    if (!this.enabled || this.volume <= 0 || !this.symbols || !this.mixer || this.destroyed) return false;
    const audio = this.sounds.get(sfx);
    if (!audio) return false;
    return this.symbols.MIX_PlayAudio(this.mixer, audio);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.symbols && this.mixer) {
      const destroyedAudio = new Set<Pointer>();
      for (const audio of this.sounds.values()) {
        if (destroyedAudio.has(audio)) continue;
        destroyedAudio.add(audio);
        this.symbols.MIX_DestroyAudio(audio);
      }
      this.sounds.clear();
      this.symbols.MIX_DestroyMixer(this.mixer);
      this.symbols.MIX_Quit();
    }
  }
}
