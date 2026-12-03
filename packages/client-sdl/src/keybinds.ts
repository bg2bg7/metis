import {
  SDLK_A,
  SDLK_B,
  SDLK_BACKSPACE,
  SDLK_C,
  SDLK_COMMA,
  SDLK_D,
  SDLK_DELETE,
  SDLK_E,
  SDLK_ESCAPE,
  SDLK_F,
  SDLK_F1,
  SDLK_F2,
  SDLK_F3,
  SDLK_F4,
  SDLK_F5,
  SDLK_F6,
  SDLK_F9,
  SDLK_F10,
  SDLK_F11,
  SDLK_G,
  SDLK_H,
  SDLK_I,
  SDLK_K,
  SDLK_L,
  SDLK_M,
  SDLK_N,
  SDLK_O,
  SDLK_P,
  SDLK_PERIOD,
  SDLK_Q,
  SDLK_QUESTION,
  SDLK_R,
  SDLK_RETURN,
  SDLK_S,
  SDLK_SLASH,
  SDLK_SPACE,
  SDLK_TAB,
  SDLK_U,
  SDLK_V,
  SDLK_W,
  SDLK_X,
  SDLK_Y,
  SDLK_Z,
} from "./sdl3";

export type KeybindCategory = "Navigation & Units" | "Unit Orders" | "Empire Screens" | "Map & Turn Controls";

export const KEYBIND_CATEGORIES: readonly KeybindCategory[] = [
  "Navigation & Units",
  "Unit Orders",
  "Empire Screens",
  "Map & Turn Controls",
];

export type KeybindActionId =
  // Navigation & Units
  | "next_unit"
  | "prev_unit"
  | "next_unit_all"
  | "prev_unit_all"
  | "center_selection"
  | "skip_unit"
  // Unit Orders
  | "found_city"
  | "fortify"
  | "toggle_auto"
  | "auto_connect"
  | "disband_unit"
  | "set_home_city"
  | "irrigate"
  | "mine"
  | "road"
  | "fortress"
  | "airbase"
  | "transform"
  | "upgrade_unit"
  | "load_unload"
  | "paradrop_mode"
  | "special_action"
  | "cancel_unit_order"
  // Empire Screens
  | "open_civilopedia"
  | "open_empire"
  | "open_tech"
  | "open_diplo"
  | "open_gov"
  | "open_space"
  | "open_demographics"
  | "open_options"
  | "open_keybinds"
  // Map & Turn Controls
  | "toggle_tile_borders"
  | "toggle_national_borders"
  | "toggle_transparent_arrows"
  | "toggle_event_feed"
  | "toggle_mute"
  | "toggle_fullscreen"
  | "undo_order"
  | "redo_order"
  | "reset_turn"
  | "save_game"
  | "regenerate_map"
  | "end_turn"
  | "cancel_selection";

export interface KeyChord {
  readonly key: number;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
}

export interface KeybindEntry {
  readonly id: KeybindActionId;
  readonly category: KeybindCategory;
  readonly label: string;
  readonly displayKeys: string;
  readonly chords: readonly KeyChord[];
}

/**
 * Canonical Civ-inspired hotkey layout for Metis's SDL3 client.
 * Camera panning uses Arrow Keys + Mouse Drag, freeing W/A/S/D for unit commands.
 */
export const DEFAULT_KEYBINDS: readonly KeybindEntry[] = [
  // Navigation & Units
  {
    id: "next_unit",
    category: "Navigation & Units",
    label: "Next Idle Unit (Center)",
    displayKeys: "Tab / W",
    chords: [{ key: SDLK_TAB }, { key: SDLK_W }],
  },
  {
    id: "prev_unit",
    category: "Navigation & Units",
    label: "Prev Idle Unit (Center)",
    displayKeys: "Shift+Tab",
    chords: [{ key: SDLK_TAB, shift: true }],
  },
  {
    id: "next_unit_all",
    category: "Navigation & Units",
    label: "Next Unit (Center)",
    displayKeys: ".",
    chords: [{ key: SDLK_PERIOD }],
  },
  {
    id: "prev_unit_all",
    category: "Navigation & Units",
    label: "Prev Unit (Center)",
    displayKeys: ",",
    chords: [{ key: SDLK_COMMA }],
  },
  {
    id: "center_selection",
    category: "Navigation & Units",
    label: "Center Unit / Open City",
    displayKeys: "C",
    chords: [{ key: SDLK_C }],
  },
  {
    id: "skip_unit",
    category: "Navigation & Units",
    label: "Skip Turn (Next & Center)",
    displayKeys: "Space / S",
    chords: [{ key: SDLK_SPACE }, { key: SDLK_S }],
  },

  // Unit Orders
  {
    id: "found_city",
    category: "Unit Orders",
    label: "Found City",
    displayKeys: "B",
    chords: [{ key: SDLK_B }],
  },
  {
    id: "fortify",
    category: "Unit Orders",
    label: "Fortify Unit",
    displayKeys: "F",
    chords: [{ key: SDLK_F }],
  },
  {
    id: "toggle_auto",
    category: "Unit Orders",
    label: "Auto-Explore / Auto-Worker",
    displayKeys: "A",
    chords: [{ key: SDLK_A }],
  },
  {
    id: "auto_connect",
    category: "Unit Orders",
    label: "Auto-Connect Network",
    displayKeys: "Shift+A",
    chords: [{ key: SDLK_A, shift: true }],
  },
  {
    id: "disband_unit",
    category: "Unit Orders",
    label: "Disband Unit",
    displayKeys: "Shift+D",
    chords: [{ key: SDLK_D, shift: true }],
  },
  {
    id: "set_home_city",
    category: "Unit Orders",
    label: "Set Home City",
    displayKeys: "H",
    chords: [{ key: SDLK_H }],
  },
  {
    id: "irrigate",
    category: "Unit Orders",
    label: "Irrigate / Farmland",
    displayKeys: "I",
    chords: [{ key: SDLK_I }],
  },
  {
    id: "mine",
    category: "Unit Orders",
    label: "Build Mine",
    displayKeys: "M",
    chords: [{ key: SDLK_M }],
  },
  {
    id: "road",
    category: "Unit Orders",
    label: "Road / Rail / Maglev",
    displayKeys: "R",
    chords: [{ key: SDLK_R }],
  },
  {
    id: "fortress",
    category: "Unit Orders",
    label: "Build Fortress",
    displayKeys: "K",
    chords: [{ key: SDLK_K }],
  },
  {
    id: "airbase",
    category: "Unit Orders",
    label: "Build Airbase",
    displayKeys: "Y",
    chords: [{ key: SDLK_Y }],
  },
  {
    id: "transform",
    category: "Unit Orders",
    label: "Transform / Clean Tile",
    displayKeys: "X",
    chords: [{ key: SDLK_X }],
  },
  {
    id: "upgrade_unit",
    category: "Unit Orders",
    label: "Upgrade Unit",
    displayKeys: "U",
    chords: [{ key: SDLK_U }],
  },
  {
    id: "load_unload",
    category: "Unit Orders",
    label: "Load / Unload Transport",
    displayKeys: "L",
    chords: [{ key: SDLK_L }],
  },
  {
    id: "paradrop_mode",
    category: "Unit Orders",
    label: "Paradrop Mode",
    displayKeys: "P",
    chords: [{ key: SDLK_P }],
  },
  {
    id: "special_action",
    category: "Unit Orders",
    label: "Spy / Embassy / Trade",
    displayKeys: "E",
    chords: [{ key: SDLK_E }],
  },
  {
    id: "cancel_unit_order",
    category: "Unit Orders",
    label: "Cancel Unit Order",
    displayKeys: "Bksp / Del",
    chords: [{ key: SDLK_BACKSPACE }, { key: SDLK_DELETE }],
  },

  // Empire Screens
  {
    id: "open_civilopedia",
    category: "Empire Screens",
    label: "Civilopedia",
    displayKeys: "F1",
    chords: [{ key: SDLK_F1 }],
  },
  {
    id: "open_empire",
    category: "Empire Screens",
    label: "Empire & Cities Advisor",
    displayKeys: "F2",
    chords: [{ key: SDLK_F2 }],
  },
  {
    id: "open_tech",
    category: "Empire Screens",
    label: "Tech Tree",
    displayKeys: "F3",
    chords: [{ key: SDLK_F3 }],
  },
  {
    id: "open_diplo",
    category: "Empire Screens",
    label: "Diplomacy & Nations",
    displayKeys: "F4",
    chords: [{ key: SDLK_F4 }],
  },
  {
    id: "open_gov",
    category: "Empire Screens",
    label: "Government & Tax Rates",
    displayKeys: "F5",
    chords: [{ key: SDLK_F5 }],
  },
  {
    id: "open_space",
    category: "Empire Screens",
    label: "Victory & Space Race",
    displayKeys: "F6",
    chords: [{ key: SDLK_F6 }],
  },
  {
    id: "open_demographics",
    category: "Empire Screens",
    label: "Demographics & Graphs",
    displayKeys: "F9",
    chords: [{ key: SDLK_F9 }],
  },
  {
    id: "open_options",
    category: "Empire Screens",
    label: "Options Menu",
    displayKeys: "O / F10",
    chords: [{ key: SDLK_O }, { key: SDLK_F10 }],
  },
  {
    id: "open_keybinds",
    category: "Empire Screens",
    label: "Keybinds Reference",
    displayKeys: "?",
    chords: [{ key: SDLK_QUESTION }, { key: SDLK_SLASH, shift: true }],
  },

  // Map & Turn Controls
  {
    id: "toggle_tile_borders",
    category: "Map & Turn Controls",
    label: "Toggle Tile Borders",
    displayKeys: "G",
    chords: [{ key: SDLK_G }],
  },
  {
    id: "toggle_national_borders",
    category: "Map & Turn Controls",
    label: "Toggle National Borders",
    displayKeys: "N",
    chords: [{ key: SDLK_N }],
  },
  {
    id: "toggle_transparent_arrows",
    category: "Map & Turn Controls",
    label: "Transparent Planning Arrows",
    displayKeys: "V",
    chords: [{ key: SDLK_V }],
  },
  {
    id: "toggle_event_feed",
    category: "Map & Turn Controls",
    label: "Toggle Turn Event Feed",
    displayKeys: "Q",
    chords: [{ key: SDLK_Q }],
  },
  {
    id: "toggle_mute",
    category: "Map & Turn Controls",
    label: "Mute / Unmute Audio",
    displayKeys: "Ctrl+M",
    chords: [{ key: SDLK_M, ctrl: true }],
  },
  {
    id: "toggle_fullscreen",
    category: "Map & Turn Controls",
    label: "Toggle Fullscreen",
    displayKeys: "F11",
    chords: [{ key: SDLK_F11 }],
  },
  {
    id: "undo_order",
    category: "Map & Turn Controls",
    label: "Undo Last Order",
    displayKeys: "Ctrl+Z",
    chords: [{ key: SDLK_Z, ctrl: true }],
  },
  {
    id: "redo_order",
    category: "Map & Turn Controls",
    label: "Redo Order",
    displayKeys: "Ctrl+Y / Ctrl+Shift+Z",
    chords: [
      { key: SDLK_Y, ctrl: true },
      { key: SDLK_Z, ctrl: true, shift: true },
    ],
  },
  {
    id: "reset_turn",
    category: "Map & Turn Controls",
    label: "Reset Turn Orders",
    displayKeys: "Ctrl+R",
    chords: [{ key: SDLK_R, ctrl: true }],
  },
  {
    id: "save_game",
    category: "Map & Turn Controls",
    label: "Save Game & Replay",
    displayKeys: "Ctrl+S",
    chords: [{ key: SDLK_S, ctrl: true }],
  },
  {
    id: "regenerate_map",
    category: "Map & Turn Controls",
    label: "Regenerate Map (Turn 1 SP)",
    displayKeys: "Ctrl+Shift+R",
    chords: [{ key: SDLK_R, ctrl: true, shift: true }],
  },
  {
    id: "end_turn",
    category: "Map & Turn Controls",
    label: "Commit / Uncommit Turn",
    displayKeys: "Enter",
    chords: [{ key: SDLK_RETURN }],
  },
  {
    id: "cancel_selection",
    category: "Map & Turn Controls",
    label: "Close Modal / Deselect",
    displayKeys: "Esc",
    chords: [{ key: SDLK_ESCAPE }],
  },
];

/**
 * Match an SDL keydown event against `DEFAULT_KEYBINDS` (or a custom list).
 * Chords with more active modifiers (`ctrl` + `shift`) are matched strictly so
 * `Ctrl+Shift+R` never collides with `Ctrl+R` or plain `R`, and `Shift+Tab`
 * never collides with `Tab`.
 */
export function matchKeybind(
  key: number,
  ctrl: boolean,
  shift: boolean,
  entries: readonly KeybindEntry[] = DEFAULT_KEYBINDS,
): KeybindActionId | null {
  // Exact modifier match: chords with explicit ctrl/shift must match exact state
  for (const entry of entries) {
    for (const chord of entry.chords) {
      if (chord.key !== key) continue;
      const wantCtrl = Boolean(chord.ctrl);
      const wantShift = Boolean(chord.shift);
      // Special case: SDLK_QUESTION ('?') is already shifted on US keyboards
      if (key === SDLK_QUESTION && !wantCtrl && !ctrl) {
        return entry.id;
      }
      if (wantCtrl === ctrl && wantShift === shift) {
        return entry.id;
      }
    }
  }
  return null;
}

export function getKeybindsByCategory(
  category: KeybindCategory,
  entries: readonly KeybindEntry[] = DEFAULT_KEYBINDS,
): readonly KeybindEntry[] {
  return entries.filter((e) => e.category === category);
}
