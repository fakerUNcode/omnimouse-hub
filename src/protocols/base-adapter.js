/**
 * Base Protocol Adapter & Binary Framing Utilities
 */

import {
  expandMacroToHardwarePrimitives,
  LOOP_MODES,
} from '../core/macro-schema.js';
import {
  bitmaskToMouseButton,
  hidUsageToKeyName,
  keyNameToHidUsage,
  mouseButtonToBitmask,
  TRIGGER_BUTTONS,
} from '../core/hid-keycodes.js';

export const OPCODES = Object.freeze({
  KEY_DOWN: 0x01,
  KEY_UP: 0x02,
  MOUSE_DOWN: 0x03,
  MOUSE_UP: 0x04,
  MOUSE_MOVE_REL: 0x05,
  MOUSE_MOVE_ABS: 0x06,
  WHEEL: 0x07,
  DELAY: 0x08,
  END: 0xff,
});

export function toInt8Byte(v) {
  const clamped = Math.max(-127, Math.min(127, Math.trunc(v)));
  return clamped < 0 ? 256 + clamped : clamped;
}

export function fromInt8Byte(b) {
  const u = b & 0xff;
  return u > 127 ? u - 256 : u;
}

export function checksumSumTo55(bytes, length = bytes.length) {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    sum = (sum + (bytes[i] & 0xff)) & 0xff;
  }
  return (0x55 - sum) & 0xff;
}

export function checksumXor(bytes, length = bytes.length) {
  let acc = 0;
  for (let i = 0; i < length; i++) {
    acc ^= bytes[i] & 0xff;
  }
  return acc & 0xff;
}

export function crc16Ccitt(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

export function invertBytesXorFF(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = (bytes[i] ^ 0xff) & 0xff;
  }
  return out;
}

export function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => (b & 0xff).toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function triggerButtonToHwIndex(buttonId) {
  const found = TRIGGER_BUTTONS.find((b) => b.id === buttonId);
  return found ? found.hwIndex : 3;
}

export function hwIndexToTriggerButton(hwIndex) {
  const found = TRIGGER_BUTTONS.find((b) => b.hwIndex === hwIndex);
  return found ? found.id : 'back';
}

export function loopModeToCode(mode) {
  return LOOP_MODES[mode]?.code ?? 0x01;
}

export function codeToLoopMode(code) {
  for (const [id, info] of Object.entries(LOOP_MODES)) {
    if (info.code === code) return id;
  }
  return 'once';
}

/**
 * Compact Rapoo-complete onboard macro bytecode encoder.
 * Header (12 bytes):
 *   [0..1]  Magic bytes (protocol-specific 2 bytes)
 *   [2]     Version (0x01)
 *   [3]     Slot index (0..7)
 *   [4]     Trigger button hwIndex
 *   [5]     Loop mode code (0x01..0x05)
 *   [6]     Repeat count (1..255)
 *   [7..8]  Body length (uint16 BE)
 *   [9..10] CRC-16/CCITT of body (uint16 BE)
 *   [11]    Flags (bit0 = hasMouseMove, bit1 = autoRelease)
 */
export function encodeStandardOnboardBytecode(
  magic,
  macro,
  primitives,
  { allowXYMove = true, allowAbsMove = true } = {}
) {
  const body = [];
  let droppedMoveCount = 0;

  for (const op of primitives) {
    switch (op.type) {
      case 'key_down':
        body.push(OPCODES.KEY_DOWN, keyNameToHidUsage(op.key));
        break;
      case 'key_up':
        body.push(OPCODES.KEY_UP, keyNameToHidUsage(op.key));
        break;
      case 'mouse_down':
        body.push(OPCODES.MOUSE_DOWN, mouseButtonToBitmask(op.button));
        break;
      case 'mouse_up':
        body.push(OPCODES.MOUSE_UP, mouseButtonToBitmask(op.button));
        break;
      case 'mouse_move':
        if (!allowXYMove) {
          droppedMoveCount++;
          break;
        }
        body.push(OPCODES.MOUSE_MOVE_REL, toInt8Byte(op.dx), toInt8Byte(op.dy));
        break;
      case 'mouse_move_abs':
        if (!allowAbsMove) {
          droppedMoveCount++;
          break;
        }
        body.push(
          OPCODES.MOUSE_MOVE_ABS,
          (op.x >> 8) & 0xff,
          op.x & 0xff,
          (op.y >> 8) & 0xff,
          op.y & 0xff
        );
        break;
      case 'wheel':
        body.push(OPCODES.WHEEL, toInt8Byte(op.deltaY), toInt8Byte(op.deltaX));
        break;
      case 'delay': {
        const ms = Math.max(0, Math.min(65535, Math.round(op.ms)));
        body.push(OPCODES.DELAY, (ms >> 8) & 0xff, ms & 0xff);
        break;
      }
    }
  }
  body.push(OPCODES.END);

  const bodyBytes = new Uint8Array(body);
  const crc = crc16Ccitt(bodyBytes);
  const hasMouseMove = primitives.some((p) => p.type === 'mouse_move' || p.type === 'mouse_move_abs');

  const header = new Uint8Array([
    magic[0] & 0xff,
    magic[1] & 0xff,
    0x01,
    macro.slot & 0xff,
    triggerButtonToHwIndex(macro.triggerButton) & 0xff,
    loopModeToCode(macro.loopMode) & 0xff,
    macro.repeatCount & 0xff,
    (bodyBytes.length >> 8) & 0xff,
    bodyBytes.length & 0xff,
    (crc >> 8) & 0xff,
    crc & 0xff,
    (hasMouseMove ? 0x01 : 0x00) | (macro.autoReleaseKeys ? 0x02 : 0x00),
  ]);

  const full = new Uint8Array(header.length + bodyBytes.length);
  full.set(header, 0);
  full.set(bodyBytes, header.length);
  return { bytes: full, crc, droppedMoveCount };
}

export function decodeStandardOnboardBytecode(magic, rawBytes) {
  if (!rawBytes || rawBytes.length < 13) return null;
  if (rawBytes[0] !== (magic[0] & 0xff) || rawBytes[1] !== (magic[1] & 0xff)) {
    return null;
  }

  const version = rawBytes[2];
  const slot = rawBytes[3];
  const triggerButton = hwIndexToTriggerButton(rawBytes[4]);
  const loopMode = codeToLoopMode(rawBytes[5]);
  const repeatCount = rawBytes[6] || 1;
  const bodyLen = (rawBytes[7] << 8) | rawBytes[8];
  const expectedCrc = (rawBytes[9] << 8) | rawBytes[10];
  const flags = rawBytes[11];

  const body = rawBytes.slice(12, 12 + bodyLen);
  const actualCrc = crc16Ccitt(body);
  if (actualCrc !== expectedCrc) {
    throw new Error(
      `Onboard flash CRC mismatch: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`
    );
  }

  const primitives = [];
  let i = 0;
  while (i < body.length) {
    const op = body[i++];
    if (op === OPCODES.END) break;
    switch (op) {
      case OPCODES.KEY_DOWN:
        primitives.push({ type: 'key_down', key: hidUsageToKeyName(body[i++]) });
        break;
      case OPCODES.KEY_UP:
        primitives.push({ type: 'key_up', key: hidUsageToKeyName(body[i++]) });
        break;
      case OPCODES.MOUSE_DOWN:
        primitives.push({ type: 'mouse_down', button: bitmaskToMouseButton(body[i++]) });
        break;
      case OPCODES.MOUSE_UP:
        primitives.push({ type: 'mouse_up', button: bitmaskToMouseButton(body[i++]) });
        break;
      case OPCODES.MOUSE_MOVE_REL: {
        const dx = fromInt8Byte(body[i++]);
        const dy = fromInt8Byte(body[i++]);
        primitives.push({ type: 'mouse_move', dx, dy });
        break;
      }
      case OPCODES.MOUSE_MOVE_ABS: {
        const x = (body[i++] << 8) | body[i++];
        const y = (body[i++] << 8) | body[i++];
        primitives.push({ type: 'mouse_move_abs', x, y });
        break;
      }
      case OPCODES.WHEEL: {
        const deltaY = fromInt8Byte(body[i++]);
        const deltaX = fromInt8Byte(body[i++]);
        primitives.push({ type: 'wheel', deltaY, deltaX });
        break;
      }
      case OPCODES.DELAY: {
        const ms = (body[i++] << 8) | body[i++];
        primitives.push({ type: 'delay', ms });
        break;
      }
      default:
        throw new Error(`Unknown onboard macro opcode: 0x${op.toString(16)}`);
    }
  }

  return {
    version,
    slot,
    triggerButton,
    loopMode,
    repeatCount,
    flags,
    crc: actualCrc,
    byteLength: 12 + bodyLen,
    primitives,
  };
}

export class BaseProtocolAdapter {
  constructor(meta) {
    this.id = meta.id;
    this.name = meta.name;
    this.shortName = meta.shortName;
    this.reportType = meta.reportType || 'feature'; // 'feature' | 'output'
    this.reportSize = meta.reportSize || 64;
    this.flashBaseAddr = meta.flashBaseAddr ?? 0x1000;
    this.slotStride = meta.slotStride ?? 0x0200;
    this.maxMacroBytes = meta.maxMacroBytes ?? 1024;
    this.supportsOnboardXYMove = meta.supportsOnboardXYMove ?? true;
    this.magic = meta.magic || [0x4f, 0x4d]; // "OM"
    this.description = meta.description || '';
  }

  getSlotAddress(slot = 0) {
    return this.flashBaseAddr + (slot & 0x07) * this.slotStride;
  }

  /**
   * Preflight check comparing macro requirements against target brand/protocol capabilities.
   */
  preflight(macroInput, brandProfile = null, options = {}) {
    const expanded = expandMacroToHardwarePrimitives(macroInput, options);
    const warnings = [];
    const errors = [];
    const supportsXY = brandProfile
      ? brandProfile.capabilities.supportsOnboardXYMove
      : this.supportsOnboardXYMove;
    const maxBytes = brandProfile
      ? Math.min(this.maxMacroBytes, brandProfile.capabilities.maxMacroBytes)
      : this.maxMacroBytes;

    if (expanded.stats.hasMouseMove && !supportsXY) {
      warnings.push(
        `硬件固件限制：当前鼠标原厂板载固件（${this.shortName}）仅支持「键盘按键 + 鼠标按键 + 延时」板载宏，不支持板载相对 X/Y 轴鼠标位移（如 ±3px 抖动）。烧录时将自动仅写入按键与延时部分；如需板载运行 X/Y 位移宏，请使用雷柏等原生支持板载位移的鼠标。`
      );
    }
    if (expanded.stats.hasAbsMove) {
      warnings.push('宏包含绝对坐标移动 (mouse_move_abs)：大多数纯板载无线鼠仅原生支持相对位移 (dx, dy)。');
    }
    if (expanded.primitives.length === 0) {
      errors.push('宏动作序列为空，无法编译烧录。');
    }

    const compiled = this.compileMacro(macroInput, {
      ...options,
      stripXYMove: Boolean(options.stripXYMove),
    });

    if (compiled.bytecode.length > maxBytes) {
      errors.push(
        `编译后字节码长度 (${compiled.bytecode.length} B) 超出目标鼠标板载单槽位上限 (${maxBytes} B)。`
      );
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      stats: expanded.stats,
      byteLength: compiled.bytecode.length,
      maxBytes,
      packetCount: compiled.packets.length,
      compiled,
    };
  }

  compileMacro(_macroInput, _options = {}) {
    throw new Error('compileMacro must be implemented by subclass');
  }

  buildDpiAndPerformancePackets(_perfConfig) {
    return [];
  }

  buildStatusQueryPacket() {
    return null;
  }

  /**
   * Applies outgoing packets to a virtual Flash/EEPROM byte map (address -> byte)
   * so the Virtual Onboard VM can read back the exact flashed memory image.
   */
  applyPacketsToFlashImage(_flashMap, _packets) {
    throw new Error('applyPacketsToFlashImage must be implemented by subclass');
  }

  decodeFromFlashImage(flashMap, slot = 0) {
    const base = this.getSlotAddress(slot);
    const slice = [];
    for (let i = 0; i < this.slotStride; i++) {
      if (!flashMap.has(base + i)) break;
      slice.push(flashMap.get(base + i));
    }
    if (slice.length < 13) return null;
    return decodeStandardOnboardBytecode(this.magic, new Uint8Array(slice));
  }
}
