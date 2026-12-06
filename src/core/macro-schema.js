/**
 * Universal Mouse Macro JSON Schema (UMM-JSON v1.0)
 * Reference Feature Standard: Rapoo (雷柏) Mouse Macro Full Specification
 *
 * Supports:
 * - Keyboard keys (key_down, key_up, key_tap)
 * - Mouse buttons (mouse_down, mouse_up, mouse_click)
 * - Mouse relative X/Y movement (left/right/up/down with auto-chunking > 127px)
 * - Mouse absolute coordinates (mouse_move_abs)
 * - Scroll wheel (vertical & horizontal)
 * - Precise / fixed / zero / random-jitter delays
 * - All 5 Rapoo loop modes: once, repeat_n, hold_loop, hold_finish_loop, toggle
 */

import {
  hidUsageToKeyName,
  keyNameToHidUsage,
  normalizeKeyName,
  normalizeMouseButton,
  TRIGGER_BUTTONS,
} from './hid-keycodes.js';

export const UMM_SCHEMA_VERSION = '1.0';

export const LOOP_MODES = Object.freeze({
  once: {
    id: 'once',
    code: 0x01,
    label: '执行一次 (Run Once)',
    description: '按下触发键后执行完整宏序列一次后停止。',
  },
  repeat_n: {
    id: 'repeat_n',
    code: 0x02,
    label: '指定次数循环 (Repeat N Times)',
    description: '按下触发键后自动重复执行指定次数（1–255 次）。',
  },
  hold_loop: {
    id: 'hold_loop',
    code: 0x03,
    label: '按住循环·松开即停 (Hold, Stop Immediately)',
    description: '按住触发键期间持续循环；松开瞬间立即中止并自动释放未弹起按键（雷柏压枪/连点默认模式）。',
  },
  hold_finish_loop: {
    id: 'hold_finish_loop',
    code: 0x04,
    label: '按住循环·完成本轮停止 (Hold, Finish Cycle)',
    description: '按住触发键持续循环；松开后执行完当前周期最后一条指令再停止。',
  },
  toggle: {
    id: 'toggle',
    code: 0x05,
    label: '开关切换循环 (Toggle On/Off)',
    description: '按一下开始无限循环，再按一下停止循环。',
  },
});

export const DELAY_MODES = Object.freeze({
  recorded: { id: 'recorded', label: '实录/自定义延时' },
  fixed: { id: 'fixed', label: '统一固定延时' },
  none: { id: 'none', label: '零延时（极速执行）' },
  random_jitter: { id: 'random_jitter', label: '随机抖动延时' },
});

export function createEmptyMacro(overrides = {}) {
  return {
    schema: 'omnimouse.macro.v1',
    version: UMM_SCHEMA_VERSION,
    name: '新建板载宏',
    description: '',
    slot: 0,
    triggerButton: 'back',
    loopMode: 'hold_loop',
    repeatCount: 1,
    delayMode: 'recorded',
    fixedDelayMs: 15,
    jitterRangeMs: [0, 5],
    autoReleaseKeys: true,
    actions: [],
    ...overrides,
  };
}

/**
 * Validates and normalizes a UMM-JSON macro object.
 * Returns { valid, errors, warnings, macro }.
 */
export function validateMacro(input) {
  const errors = [];
  const warnings = [];

  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['宏数据必须是 JSON 对象。'], warnings, macro: null };
  }

  const macro = createEmptyMacro({
    name: typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '导入的宏',
    description: typeof input.description === 'string' ? input.description.trim() : '',
    slot: Number.isInteger(input.slot) ? Math.max(0, Math.min(7, input.slot)) : 0,
    triggerButton: input.triggerButton || input.bindButton || 'back',
    loopMode: input.loopMode || 'once',
    repeatCount: Number.isFinite(Number(input.repeatCount))
      ? Math.max(1, Math.min(255, Math.round(Number(input.repeatCount))))
      : 1,
    delayMode: input.delayMode || 'recorded',
    fixedDelayMs: Number.isFinite(Number(input.fixedDelayMs))
      ? Math.max(0, Math.min(65535, Math.round(Number(input.fixedDelayMs))))
      : 15,
    jitterRangeMs: Array.isArray(input.jitterRangeMs) && input.jitterRangeMs.length === 2
      ? [
          Math.max(0, Math.round(Number(input.jitterRangeMs[0]) || 0)),
          Math.max(0, Math.round(Number(input.jitterRangeMs[1]) || 0)),
        ]
      : [0, 5],
    autoReleaseKeys: input.autoReleaseKeys !== false,
    actions: [],
  });

  if (!TRIGGER_BUTTONS.some((b) => b.id === macro.triggerButton)) {
    warnings.push(`触发键 "${macro.triggerButton}" 不在标准列表中，已回退为 "back"。`);
    macro.triggerButton = 'back';
  }

  if (!LOOP_MODES[macro.loopMode]) {
    errors.push(`不支持的循环模式: "${macro.loopMode}"（支持: ${Object.keys(LOOP_MODES).join(', ')}）`);
  }

  if (!DELAY_MODES[macro.delayMode]) {
    warnings.push(`未知延时模式 "${macro.delayMode}"，已回退为 "recorded"。`);
    macro.delayMode = 'recorded';
  }

  const rawActions = Array.isArray(input.actions) ? input.actions : [];
  if (rawActions.length === 0) {
    warnings.push('当前宏没有任何动作步骤。');
  }

  rawActions.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`第 ${idx + 1} 条动作格式无效。`);
      return;
    }
    const type = String(raw.type || '').trim().toLowerCase();

    switch (type) {
      case 'key_down':
      case 'key_up':
      case 'key_tap': {
        const key = normalizeKeyName(raw.key ?? raw.code);
        if (!key) {
          errors.push(`第 ${idx + 1} 条动作无法识别的键盘按键: "${raw.key ?? raw.code}"`);
          return;
        }
        const action = { type, key };
        if (type === 'key_tap') {
          action.durationMs = clampInt(raw.durationMs ?? 20, 1, 60000);
        }
        macro.actions.push(action);
        break;
      }

      case 'mouse_down':
      case 'mouse_up':
      case 'mouse_click': {
        const button = normalizeMouseButton(raw.button ?? raw.key ?? 'left');
        if (!button) {
          errors.push(`第 ${idx + 1} 条动作无法识别的鼠标按键: "${raw.button}"`);
          return;
        }
        const action = { type, button };
        if (type === 'mouse_click') {
          action.durationMs = clampInt(raw.durationMs ?? 20, 1, 60000);
        }
        macro.actions.push(action);
        break;
      }

      case 'mouse_move':
      case 'move':
      case 'move_rel': {
        const dx = clampInt(raw.dx ?? raw.x ?? 0, -32767, 32767);
        const dy = clampInt(raw.dy ?? raw.y ?? 0, -32767, 32767);
        const steps = clampInt(raw.steps ?? 1, 1, 64);
        const intervalMs = clampInt(raw.intervalMs ?? 0, 0, 10000);
        if (dx === 0 && dy === 0) {
          warnings.push(`第 ${idx + 1} 条鼠标位移 (dx=0, dy=0) 无实际位移。`);
        }
        macro.actions.push({ type: 'mouse_move', dx, dy, steps, intervalMs });
        break;
      }

      case 'mouse_move_abs':
      case 'move_abs': {
        const x = clampInt(raw.x ?? 0, 0, 65535);
        const y = clampInt(raw.y ?? 0, 0, 65535);
        macro.actions.push({ type: 'mouse_move_abs', x, y });
        break;
      }

      case 'wheel':
      case 'scroll': {
        const deltaY = clampInt(raw.deltaY ?? raw.delta ?? 0, -127, 127);
        const deltaX = clampInt(raw.deltaX ?? 0, -127, 127);
        macro.actions.push({ type: 'wheel', deltaY, deltaX });
        break;
      }

      case 'delay':
      case 'wait':
      case 'sleep': {
        const ms = clampInt(raw.ms ?? raw.durationMs ?? raw.value ?? 10, 0, 65535);
        macro.actions.push({ type: 'delay', ms });
        break;
      }

      default:
        errors.push(`第 ${idx + 1} 条动作包含未知类型: "${raw.type}"`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    macro,
  };
}

/**
 * Compiles high-level macro actions into primitive hardware-ready events:
 * - Expands key_tap -> key_down + delay + key_up
 * - Expands mouse_click -> mouse_down + delay + mouse_up
 * - Splits mouse_move with steps > 1 into smooth interpolated increments
 * - Auto-chunks any |dx| > 127 or |dy| > 127 into signed int8 HID packets (-127..127)
 * - Applies delayMode (recorded / fixed / none / random_jitter)
 * - Auto-releases any dangling pressed keys/buttons at sequence end when autoReleaseKeys=true
 */
export function expandMacroToHardwarePrimitives(macroInput, { seed = null } = {}) {
  const { valid, errors, macro } = validateMacro(macroInput);
  if (!valid) {
    throw new Error(`Invalid macro: ${errors.join('; ')}`);
  }

  const rng = createSeededRandom(seed);
  const primitives = [];
  const heldKeys = new Set();
  const heldButtons = new Set();

  const resolveDelay = (ms) => {
    if (macro.delayMode === 'none') return 0;
    if (macro.delayMode === 'fixed') return macro.fixedDelayMs;
    if (macro.delayMode === 'random_jitter') {
      const [minJ, maxJ] = macro.jitterRangeMs;
      const lo = Math.min(minJ, maxJ);
      const hi = Math.max(minJ, maxJ);
      const jitter = lo + Math.floor(rng() * (hi - lo + 1));
      return Math.min(65535, Math.max(0, ms + jitter));
    }
    return Math.min(65535, Math.max(0, ms));
  };

  const pushDelay = (ms) => {
    const finalMs = resolveDelay(ms);
    if (finalMs <= 0) return;
    // Coalesce consecutive delays to save precious onboard EEPROM bytes
    const last = primitives[primitives.length - 1];
    if (last && last.type === 'delay') {
      last.ms = Math.min(65535, last.ms + finalMs);
    } else {
      primitives.push({ type: 'delay', ms: finalMs });
    }
  };

  const pushChunkedMove = (dx, dy) => {
    let remX = Math.trunc(dx);
    let remY = Math.trunc(dy);
    if (remX === 0 && remY === 0) return;
    while (remX !== 0 || remY !== 0) {
      const stepX = Math.max(-127, Math.min(127, remX));
      const stepY = Math.max(-127, Math.min(127, remY));
      primitives.push({ type: 'mouse_move', dx: stepX, dy: stepY });
      remX -= stepX;
      remY -= stepY;
    }
  };

  for (const action of macro.actions) {
    switch (action.type) {
      case 'key_down':
        heldKeys.add(action.key);
        primitives.push({ type: 'key_down', key: action.key });
        break;
      case 'key_up':
        heldKeys.delete(action.key);
        primitives.push({ type: 'key_up', key: action.key });
        break;
      case 'key_tap':
        primitives.push({ type: 'key_down', key: action.key });
        pushDelay(action.durationMs ?? 20);
        primitives.push({ type: 'key_up', key: action.key });
        break;
      case 'mouse_down':
        heldButtons.add(action.button);
        primitives.push({ type: 'mouse_down', button: action.button });
        break;
      case 'mouse_up':
        heldButtons.delete(action.button);
        primitives.push({ type: 'mouse_up', button: action.button });
        break;
      case 'mouse_click':
        primitives.push({ type: 'mouse_down', button: action.button });
        pushDelay(action.durationMs ?? 20);
        primitives.push({ type: 'mouse_up', button: action.button });
        break;
      case 'mouse_move': {
        const steps = Math.max(1, action.steps || 1);
        let accX = 0;
        let accY = 0;
        for (let s = 1; s <= steps; s++) {
          const targetX = Math.round((action.dx * s) / steps);
          const targetY = Math.round((action.dy * s) / steps);
          const incX = targetX - accX;
          const incY = targetY - accY;
          accX = targetX;
          accY = targetY;
          pushChunkedMove(incX, incY);
          if (s < steps && action.intervalMs > 0) {
            pushDelay(action.intervalMs);
          }
        }
        break;
      }
      case 'mouse_move_abs':
        primitives.push({ type: 'mouse_move_abs', x: action.x, y: action.y });
        break;
      case 'wheel':
        primitives.push({ type: 'wheel', deltaY: action.deltaY, deltaX: action.deltaX });
        break;
      case 'delay':
        pushDelay(action.ms);
        break;
    }
  }

  if (macro.autoReleaseKeys) {
    for (const btn of heldButtons) {
      primitives.push({ type: 'mouse_up', button: btn });
    }
    for (const key of heldKeys) {
      primitives.push({ type: 'key_up', key });
    }
  }

  return {
    macro,
    primitives,
    stats: summarizePrimitives(primitives),
  };
}

export function summarizePrimitives(primitives) {
  let totalDelayMs = 0;
  let totalDx = 0;
  let totalDy = 0;
  let hasMouseMove = false;
  let hasAbsMove = false;
  let keyEvents = 0;
  let mouseButtonEvents = 0;
  let wheelEvents = 0;

  for (const p of primitives) {
    if (p.type === 'delay') totalDelayMs += p.ms;
    if (p.type === 'mouse_move') {
      hasMouseMove = true;
      totalDx += p.dx;
      totalDy += p.dy;
    }
    if (p.type === 'mouse_move_abs') {
      hasAbsMove = true;
    }
    if (p.type === 'key_down' || p.type === 'key_up') keyEvents++;
    if (p.type === 'mouse_down' || p.type === 'mouse_up') mouseButtonEvents++;
    if (p.type === 'wheel') wheelEvents++;
  }

  return {
    primitiveCount: primitives.length,
    totalDelayMs,
    totalDx,
    totalDy,
    hasMouseMove,
    hasAbsMove,
    keyEvents,
    mouseButtonEvents,
    wheelEvents,
  };
}

/**
 * Multi-format macro importer:
 * 1. UMM-JSON v1.0 object or profile bundle { macros: [...] }
 * 2. Bare JSON array of actions
 * 3. Rapoo/Logitech-like simplified JSON ({ events: [...] })
 * 4. CSV trajectory (dx,dy,delay_ms)
 */
export function importMacroFromText(rawText, fallbackName = '导入宏') {
  const text = String(rawText ?? '').trim();
  if (!text) {
    throw new Error('导入内容为空。');
  }

  // Try JSON first
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsed = JSON.parse(text);

    // 1. Rapoo Official AHub JSON format: { Platform: "AHub", Macro: { Name, PlayType, CycleNumber, IgnoreDelay, InfoList: [...] } }
    if (parsed && typeof parsed === 'object' && parsed.Macro && Array.isArray(parsed.Macro.InfoList)) {
      const converted = parseRapooAHubMacro(parsed, fallbackName);
      return {
        format: 'rapoo-ahub-json',
        compressedFrom: converted.compressedFrom,
        macros: [converted.macro],
      };
    }

    // 2. Multi-macro profile bundle
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.macros)) {
      const results = parsed.macros.map((m, i) => {
        const res = validateMacro({ name: `${fallbackName}_${i + 1}`, ...m });
        if (!res.valid) throw new Error(`宏 #${i + 1} 校验失败: ${res.errors.join('; ')}`);
        return res.macro;
      });
      return { format: 'umm-bundle', macros: results };
    }

    // Bare action array
    if (Array.isArray(parsed)) {
      const res = validateMacro({ name: fallbackName, actions: parsed });
      if (!res.valid) throw new Error(res.errors.join('; '));
      return { format: 'action-array', macros: [res.macro] };
    }

    // Rapoo/third-party style { events: [...] }
    if (parsed && Array.isArray(parsed.events) && !parsed.actions) {
      const normalizedActions = parsed.events.map(convertLegacyEvent);
      const res = validateMacro({
        name: parsed.name || fallbackName,
        loopMode: parsed.loopMode || 'once',
        repeatCount: parsed.repeatCount || 1,
        triggerButton: parsed.triggerButton || 'back',
        actions: normalizedActions,
      });
      if (!res.valid) throw new Error(res.errors.join('; '));
      return { format: 'legacy-events-json', macros: [res.macro] };
    }

    // Standard single UMM-JSON object
    const res = validateMacro({ name: fallbackName, ...parsed });
    if (!res.valid) throw new Error(res.errors.join('; '));
    return { format: 'umm-json', macros: [res.macro] };
  }

  // Fallback: CSV trajectory (dx,dy,delay_ms)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const actions = [];
  for (const line of lines) {
    const parts = line.split(/[,\t;]+/).map((s) => s.trim());
    if (parts.length >= 2 && !Number.isNaN(Number(parts[0])) && !Number.isNaN(Number(parts[1]))) {
      const dx = Math.round(Number(parts[0]));
      const dy = Math.round(Number(parts[1]));
      const ms = parts.length >= 3 && !Number.isNaN(Number(parts[2])) ? Math.round(Number(parts[2])) : 10;
      actions.push({ type: 'mouse_move', dx, dy, steps: 1, intervalMs: 0 });
      if (ms > 0) actions.push({ type: 'delay', ms });
    }
  }
  if (actions.length === 0) {
    throw new Error('无法解析导入文件：请提供 UMM-JSON、动作数组 JSON 或 dx,dy,delay_ms 格式的 CSV。');
  }
  const res = validateMacro({
    name: fallbackName,
    loopMode: 'hold_loop',
    actions,
  });
  return { format: 'csv-trajectory', macros: [res.macro] };
}

function convertLegacyEvent(ev) {
  const kind = String(ev.event || ev.type || ev.cmd || '').toLowerCase();
  if (kind.includes('move')) {
    return { type: 'mouse_move', dx: Number(ev.dx ?? ev.x ?? 0), dy: Number(ev.dy ?? ev.y ?? 0) };
  }
  if (kind.includes('delay') || kind.includes('sleep') || kind.includes('wait')) {
    return { type: 'delay', ms: Number(ev.ms ?? ev.time ?? ev.delay ?? 10) };
  }
  if (kind.includes('mouse')) {
    const btn = ev.button || 'left';
    if (kind.includes('down') || kind.includes('press')) return { type: 'mouse_down', button: btn };
    if (kind.includes('up') || kind.includes('release')) return { type: 'mouse_up', button: btn };
    return { type: 'mouse_click', button: btn, durationMs: Number(ev.durationMs ?? 20) };
  }
  if (kind.includes('wheel') || kind.includes('scroll')) {
    return { type: 'wheel', deltaY: Number(ev.deltaY ?? ev.delta ?? 0), deltaX: Number(ev.deltaX ?? 0) };
  }
  if (kind.includes('down') || kind.includes('press')) {
    return { type: 'key_down', key: ev.key ?? ev.code };
  }
  if (kind.includes('up') || kind.includes('release')) {
    return { type: 'key_up', key: ev.key ?? ev.code };
  }
  return { type: 'key_tap', key: ev.key ?? ev.code, durationMs: Number(ev.durationMs ?? 20) };
}

export function exportMacroToJson(macro, pretty = true) {
  const { valid, errors, macro: clean } = validateMacro(macro);
  if (!valid) throw new Error(`Cannot export invalid macro: ${errors.join('; ')}`);
  return JSON.stringify(clean, null, pretty ? 2 : 0);
}

const RAPOO_MOUSE_CODE_TO_BTN = Object.freeze({
  240: 'left',
  241: 'right',
  242: 'middle',
  243: 'back',
  244: 'forward',
});

const BTN_TO_RAPOO_MOUSE_CODE = Object.freeze({
  left: 240,
  right: 241,
  middle: 242,
  back: 243,
  forward: 244,
});

const RAPOO_PLAYTYPE_TO_LOOP = Object.freeze({
  0: 'once',
  1: 'repeat_n',
  2: 'toggle',
  3: 'hold_loop',
  4: 'hold_finish_loop',
});

const LOOP_TO_RAPOO_PLAYTYPE = Object.freeze({
  once: 0,
  repeat_n: 1,
  toggle: 2,
  hold_loop: 3,
  hold_finish_loop: 4,
});

/**
 * Compresses exact periodic repeating cycles inside hold_loop macros
 * (e.g. Rapoo AHub 601-step JitterHold files where [delay 5, move(+3,+3), delay 5, move(-3,-3)] repeats 150x)
 * so they remain readable and fit comfortably inside constrained onboard flash slots.
 */
export function compressPeriodicActions(actions, loopMode) {
  if (!Array.isArray(actions) || actions.length < 24 || loopMode !== 'hold_loop') {
    return { actions, compressedFrom: 0 };
  }

  // Optional 1-item leading press (e.g., mouse_down left/right)
  let prefixLen = 0;
  if (actions[0] && (actions[0].type === 'mouse_down' || actions[0].type === 'key_down')) {
    prefixLen = 1;
  }
  const body = actions.slice(prefixLen);
  const sigs = body.map((a) => JSON.stringify(a));

  for (let period = 2; period <= Math.min(16, Math.floor(body.length / 4)); period++) {
    if (body.length % period !== 0) continue;
    let exactMatch = true;
    for (let i = period; i < body.length; i++) {
      if (sigs[i] !== sigs[i % period]) {
        exactMatch = false;
        break;
      }
    }
    if (exactMatch) {
      return {
        actions: [...actions.slice(0, prefixLen), ...body.slice(0, period)],
        compressedFrom: actions.length,
      };
    }
  }
  return { actions, compressedFrom: 0 };
}

/**
 * Parses official Rapoo AHub exported macro JSON:
 * { Platform: "AHub", Macro: { Name, ID, CycleNumber, IgnoreDelay, PlayType, InfoList: [...] } }
 */
export function parseRapooAHubMacro(parsed, fallbackName = '雷柏导入宏') {
  const m = parsed.Macro || {};
  const infoList = Array.isArray(m.InfoList) ? m.InfoList : [];
  const rawActions = [];

  for (const item of infoList) {
    if (!item || typeof item !== 'object') continue;
    const type = Number(item.Type);
    const actionFlag = Number(item.Action);
    const keyCode = Number(item.KeyCode);

    if (type === 1) {
      // Mouse button or keyboard key
      const isDown = actionFlag === 1;
      if (RAPOO_MOUSE_CODE_TO_BTN[keyCode]) {
        rawActions.push({
          type: isDown ? 'mouse_down' : 'mouse_up',
          button: RAPOO_MOUSE_CODE_TO_BTN[keyCode],
        });
      } else if (keyCode === 245 || keyCode === 246) {
        rawActions.push({ type: 'wheel', deltaY: keyCode === 245 ? 1 : -1, deltaX: 0 });
      } else if (keyCode > 0) {
        const keyName = normalizeKeyName(keyCode) || hidUsageToKeyName(keyCode);
        if (normalizeKeyName(keyName)) {
          rawActions.push({ type: isDown ? 'key_down' : 'key_up', key: normalizeKeyName(keyName) });
        }
      }
    } else if (type === 2) {
      const ms = Math.max(0, Math.min(65535, Math.round(Number(item.Delay) || 0)));
      if (ms > 0) rawActions.push({ type: 'delay', ms });
    } else if (type === 3) {
      const dx = Math.round(Number(item.X) || 0);
      const dy = Math.round(Number(item.Y) || 0);
      if (dx !== 0 || dy !== 0) {
        rawActions.push({ type: 'mouse_move', dx, dy, steps: 1, intervalMs: 0 });
      }
    } else if (type === 4) {
      rawActions.push({
        type: 'mouse_move_abs',
        x: Math.max(0, Math.round(Number(item.X) || 0)),
        y: Math.max(0, Math.round(Number(item.Y) || 0)),
      });
    }
  }

  let loopMode = RAPOO_PLAYTYPE_TO_LOOP[Number(m.PlayType)] || 'hold_loop';
  const cycleNum = Number(m.CycleNumber) || 0;
  if (loopMode === 'repeat_n' && cycleNum <= 1) {
    loopMode = 'once';
  }

  // Infer trigger button smartly from leading mouse button press (e.g., 240 -> left, 241 -> right)
  let inferredTrigger = 'back';
  if (rawActions[0]?.type === 'mouse_down' && rawActions[0].button) {
    inferredTrigger = rawActions[0].button;
  }

  const { actions: finalActions, compressedFrom } = compressPeriodicActions(rawActions, loopMode);

  // If the original Rapoo hold_loop macro intentionally keeps a button held without an explicit release
  // (e.g. FPS jitter-hold macros), keep autoReleaseKeys=false per cycle so firing stays continuous until release.
  const hasExplicitUp = rawActions.some((a) => a.type === 'mouse_up' || a.type === 'key_up');
  const keepHeldAcrossCycle = loopMode === 'hold_loop' && !hasExplicitUp && rawActions[0]?.type === 'mouse_down';

  const res = validateMacro({
    name: typeof m.Name === 'string' && m.Name.trim() ? m.Name.trim() : fallbackName,
    description: compressedFrom
      ? `由雷柏 AHub JSON 导入（原 ${compressedFrom} 步重复周期已无损精简为 ${finalActions.length} 步循环）`
      : `由雷柏 AHub JSON 导入（共 ${finalActions.length} 步）`,
    slot: Number.isInteger(m.ID) ? Math.max(0, Math.min(7, m.ID)) : 0,
    triggerButton: inferredTrigger,
    loopMode,
    repeatCount: cycleNum > 0 ? Math.min(255, cycleNum) : 1,
    delayMode: m.IgnoreDelay ? 'none' : 'recorded',
    autoReleaseKeys: !keepHeldAcrossCycle,
    actions: finalActions,
  });

  if (!res.valid) {
    throw new Error(`雷柏 AHub 宏解析失败: ${res.errors.join('; ')}`);
  }

  return { macro: res.macro, compressedFrom };
}

/**
 * Exports any universal macro back to official Rapoo AHub JSON format.
 */
export function exportMacroToRapooAHubJson(macroInput, pretty = true) {
  const { macro, primitives } = expandMacroToHardwarePrimitives(macroInput, { seed: 42 });
  const infoList = [];

  for (const op of primitives) {
    if (op.type === 'mouse_down' || op.type === 'mouse_up') {
      infoList.push({
        Action: op.type === 'mouse_down' ? 1 : 0,
        Delay: 0,
        KeyCode: BTN_TO_RAPOO_MOUSE_CODE[op.button] ?? 240,
        Type: 1,
        X: 0,
        Y: 0,
      });
    } else if (op.type === 'key_down' || op.type === 'key_up') {
      infoList.push({
        Action: op.type === 'key_down' ? 1 : 0,
        Delay: 0,
        KeyCode: keyNameToHidUsage(op.key),
        Type: 1,
        X: 0,
        Y: 0,
      });
    } else if (op.type === 'delay') {
      infoList.push({ Action: 0, Delay: op.ms, KeyCode: 0, Type: 2, X: 0, Y: 0 });
    } else if (op.type === 'mouse_move') {
      infoList.push({ Action: 0, Delay: 0, KeyCode: 0, Type: 3, X: op.dx, Y: op.dy });
    } else if (op.type === 'mouse_move_abs') {
      infoList.push({ Action: 0, Delay: 0, KeyCode: 0, Type: 4, X: op.x, Y: op.y });
    }
  }

  const out = {
    Macro: {
      CycleNumber: macro.loopMode === 'repeat_n' ? macro.repeatCount : 0,
      ID: macro.slot,
      IgnoreDelay: macro.delayMode === 'none',
      InfoList: infoList,
      Name: macro.name,
      PlayType: LOOP_TO_RAPOO_PLAYTYPE[macro.loopMode] ?? 3,
    },
    Platform: 'AHub',
  };
  return JSON.stringify(out, null, pretty ? 2 : 0);
}

function clampInt(val, min, max) {
  const n = Math.round(Number(val) || 0);
  return Math.max(min, Math.min(max, n));
}

function createSeededRandom(seed) {
  if (seed === null || seed === undefined) return Math.random;
  let state = Number(seed) >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}
