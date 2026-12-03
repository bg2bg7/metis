import type { Sdl3Context } from "./sdl3";
import { UI_THEME } from "./ui-theme";

export interface FocusableItem<TAction = unknown> {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly action: TAction;
}

/**
 * Shared keyboard focus-ring controller for interactive SDL3 modals.
 * Supports `Tab` / `Shift+Tab` / `Up` / `Down` cycling and `Enter` / `Space` activation.
 */
export class FocusNavState {
  focusedIndex: number | null = null;

  reset(): void {
    this.focusedIndex = null;
  }

  move(delta: number, count: number): void {
    if (count <= 0) {
      this.focusedIndex = null;
      return;
    }
    if (this.focusedIndex === null) {
      this.focusedIndex = delta >= 0 ? 0 : count - 1;
      return;
    }
    this.focusedIndex = (((this.focusedIndex + delta) % count) + count) % count;
  }

  clamp(count: number): void {
    if (count <= 0) {
      this.focusedIndex = null;
    } else if (this.focusedIndex !== null && this.focusedIndex >= count) {
      this.focusedIndex = count - 1;
    }
  }

  getFocused<TAction>(items: readonly FocusableItem<TAction>[]): FocusableItem<TAction> | null {
    if (this.focusedIndex === null || this.focusedIndex < 0 || this.focusedIndex >= items.length) {
      return null;
    }
    return items[this.focusedIndex] ?? null;
  }

  drawFocusRing(sdl: Sdl3Context, items: readonly FocusableItem<unknown>[]): void {
    const item = this.getFocused(items);
    if (!item) return;
    sdl.setDrawColor(UI_THEME.borderGold[0], UI_THEME.borderGold[1], UI_THEME.borderGold[2], 255);
    sdl.drawRect(item.x - 2, item.y - 2, item.w + 4, item.h + 4);
    sdl.setDrawColor(255, 240, 170, 220);
    sdl.drawRect(item.x - 1, item.y - 1, item.w + 2, item.h + 2);
  }
}
