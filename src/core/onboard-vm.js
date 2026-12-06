/**
 * Virtual Onboard Mouse Firmware VM (板载运行验证引擎)
 *
 * Proves true onboard execution:
 * 1. Receives ONLY the raw Flash/EEPROM byte image flashed via HID packets
 *    (driver is completely disconnected).
 * 2. Decodes the onboard bytecode directly via the protocol adapter's
 *    firmware decoder (decodeMacroBytecode).
 * 3. Executes all 5 Rapoo loop modes (once, repeat_n, hold_loop,
 *    hold_finish_loop, toggle) faithfully, outputting HID reports
 *    (keyboard keys, mouse buttons, mouse relative dx/dy, wheel).
 */

import { LOOP_MODES } from './macro-schema.js';

export class OnboardMouseVM {
  constructor(adapter, eepromImage) {
    this.adapter = adapter;
    this.eepromImage = eepromImage;
    this.cursor = { x: 0, y: 0 };
    this.pressedKeys = new Set();
    this.pressedButtons = new Set();
    this.log = [];
    this.path = [{ x: 0, y: 0, t: 0, event: 'origin' }];
    this.elapsedMs = 0;
  }

  /**
   * Simulates pressing (and optionally holding/releasing) a physical mouse
   * trigger button while disconnected from any host driver software.
   *
   * @param {number} slot - Onboard macro slot index (0..7)
   * @param {object} options
   * @param {number} options.holdDurationMs - How long the user holds the physical button (for hold_loop / hold_finish_loop)
   * @param {number} options.maxSimMs - Safety time cap for infinite/toggle modes
   * @param {number} options.maxCycles - Safety cycle cap
   * @param {boolean} options.secondPressToStop - For toggle mode, whether user presses again at holdDurationMs
   */
  simulateTrigger(slot = 0, options = {}) {
    const {
      holdDurationMs = 350,
      maxSimMs = 2000,
      maxCycles = 20,
      secondPressToStop = true,
    } = options;

    const decoded = this.adapter.decodeFromFlashImage(this.eepromImage, slot);
    if (!decoded || !decoded.primitives || decoded.primitives.length === 0) {
      return {
        decoded,
        cyclesCompleted: 0,
        stoppedReason: 'empty_slot',
        elapsedMs: 0,
        cursor: { ...this.cursor },
        path: [...this.path],
        log: [...this.log],
      };
    }

    const mode = decoded.loopMode || 'once';
    const repeatTarget = mode === 'repeat_n' ? Math.max(1, decoded.repeatCount || 1) : 1;

    this.cursor = { x: 0, y: 0 };
    this.pressedKeys.clear();
    this.pressedButtons.clear();
    this.log = [];
    this.path = [{ x: 0, y: 0, t: 0, event: 'origin' }];
    this.elapsedMs = 0;

    let cyclesCompleted = 0;
    let stoppedReason = 'completed';

    const pushLog = (entry) => {
      this.log.push({ t: this.elapsedMs, ...entry });
    };

    const releaseAll = () => {
      for (const btn of [...this.pressedButtons]) {
        this.pressedButtons.delete(btn);
        pushLog({ type: 'mouse_up', button: btn, note: 'auto-release on stop' });
      }
      for (const key of [...this.pressedKeys]) {
        this.pressedKeys.delete(key);
        pushLog({ type: 'key_up', key, note: 'auto-release on stop' });
      }
    };

    const shouldAbortMidCycle = () => {
      if (this.elapsedMs >= maxSimMs) {
        stoppedReason = 'sim_time_cap';
        return true;
      }
      if (mode === 'hold_loop' && this.elapsedMs >= holdDurationMs) {
        stoppedReason = 'button_released_immediately';
        return true;
      }
      if (mode === 'toggle' && secondPressToStop && this.elapsedMs >= holdDurationMs) {
        stoppedReason = 'toggle_second_press_stop';
        return true;
      }
      return false;
    };

    const shouldStartNextCycle = () => {
      if (cyclesCompleted >= maxCycles) {
        stoppedReason = 'sim_cycle_cap';
        return false;
      }
      if (this.elapsedMs >= maxSimMs) {
        stoppedReason = 'sim_time_cap';
        return false;
      }
      if (mode === 'once') return cyclesCompleted < 1;
      if (mode === 'repeat_n') return cyclesCompleted < repeatTarget;
      if (mode === 'hold_loop') return this.elapsedMs < holdDurationMs;
      if (mode === 'hold_finish_loop') {
        if (this.elapsedMs >= holdDurationMs && cyclesCompleted > 0) {
          stoppedReason = 'button_released_after_cycle';
          return false;
        }
        return true;
      }
      if (mode === 'toggle') {
        if (secondPressToStop && this.elapsedMs >= holdDurationMs && cyclesCompleted > 0) {
          stoppedReason = 'toggle_second_press_stop';
          return false;
        }
        return true;
      }
      return false;
    };

    while (shouldStartNextCycle()) {
      let aborted = false;
      for (const op of decoded.primitives) {
        if (op.type === 'delay') {
          if (
            (mode === 'hold_loop' || (mode === 'toggle' && secondPressToStop)) &&
            this.elapsedMs + op.ms > holdDurationMs
          ) {
            this.elapsedMs = holdDurationMs;
            stoppedReason =
              mode === 'hold_loop' ? 'button_released_immediately' : 'toggle_second_press_stop';
            aborted = true;
            break;
          }
          this.elapsedMs += op.ms;
          pushLog({ type: 'delay', ms: op.ms });
          if (shouldAbortMidCycle()) {
            aborted = true;
            break;
          }
          continue;
        }

        switch (op.type) {
          case 'key_down':
            this.pressedKeys.add(op.key);
            pushLog({ type: 'key_down', key: op.key });
            break;
          case 'key_up':
            this.pressedKeys.delete(op.key);
            pushLog({ type: 'key_up', key: op.key });
            break;
          case 'mouse_down':
            this.pressedButtons.add(op.button);
            pushLog({ type: 'mouse_down', button: op.button });
            this.path.push({
              x: this.cursor.x,
              y: this.cursor.y,
              t: this.elapsedMs,
              event: `mouse_down:${op.button}`,
            });
            break;
          case 'mouse_up':
            this.pressedButtons.delete(op.button);
            pushLog({ type: 'mouse_up', button: op.button });
            break;
          case 'mouse_move':
            this.cursor.x += op.dx;
            this.cursor.y += op.dy;
            pushLog({
              type: 'mouse_move',
              dx: op.dx,
              dy: op.dy,
              x: this.cursor.x,
              y: this.cursor.y,
            });
            this.path.push({
              x: this.cursor.x,
              y: this.cursor.y,
              t: this.elapsedMs,
              event: 'move',
            });
            break;
          case 'mouse_move_abs':
            this.cursor.x = op.x;
            this.cursor.y = op.y;
            pushLog({ type: 'mouse_move_abs', x: op.x, y: op.y });
            this.path.push({ x: op.x, y: op.y, t: this.elapsedMs, event: 'move_abs' });
            break;
          case 'wheel':
            pushLog({ type: 'wheel', deltaY: op.deltaY, deltaX: op.deltaX });
            break;
        }

        if (shouldAbortMidCycle()) {
          aborted = true;
          break;
        }
      }

      if (aborted) {
        releaseAll();
        break;
      }

      cyclesCompleted++;

      // Guard against zero-delay infinite loops in simulation
      if (
        (mode === 'hold_loop' || mode === 'hold_finish_loop' || mode === 'toggle') &&
        this.elapsedMs === 0 &&
        cyclesCompleted >= 1
      ) {
        this.elapsedMs += 1;
      }
    }

    releaseAll();

    return {
      decoded,
      loopModeLabel: LOOP_MODES[mode]?.label || mode,
      cyclesCompleted,
      stoppedReason,
      elapsedMs: this.elapsedMs,
      cursor: { ...this.cursor },
      path: [...this.path],
      log: [...this.log],
    };
  }
}
