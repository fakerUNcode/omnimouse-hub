/**
 * CompX / Rongyuan (容圆) 17-Byte HID Protocol Adapter — Native ATK / VXE / VGN EEPROM Format
 *
 * Verified directly against live ATK Wireless mouse 8k NANO dongle-L (VID 0x373B / PID 0x11FE):
 *
 * 1. Transport Frame (17 bytes, Report ID 0x08 Output Report on Usage Page 0xFF02):
 *    buf[0]     = 0x08 (Report ID)
 *    buf[1]     = Sub-command (0x03=Online, 0x04=Battery, 0x07=Write EEPROM, 0x08=Read EEPROM)
 *    buf[2]     = 0x00
 *    buf[3..4]  = 16-bit Big-Endian EEPROM Address
 *    buf[5]     = Payload length (1..10 bytes)
 *    buf[6..15] = Payload data (zero-padded)
 *    buf[16]    = Checksum: (0x55 - sum(buf[0..15])) & 0xFF
 *
 * 2. Native Button Table (0x0060 + buttonIndex * 4, 4 bytes per button):
 *    [keyType, param1, param2, checksum] where sum(4 bytes) % 256 == 0x55
 *    - Standard mouse button: [0x01, bitmask(0x01/0x02/0x04/0x08/0x10), 0x00, chk]
 *    - Macro binding:         [0x06, slotIndex, loopParam, chk]
 *      where loopParam: 0x01..0xFD = repeat N times, 0xFE = hold while pressed, 0xFF = toggle
 *      (Verified live from 0x0060: 06 00 FE 51 -> Macro #0, Hold Loop, 0x06+0x00+0xFE+0x51 = 0x155)
 *
 * 3. Native Macro Slot (0x0300 + slot * 0x0180, 384 bytes per slot, max 70 events):
 *    - [0x00]       nameLen (1..30)
 *    - [0x01..0x1E] macro name (30 bytes, padded with 0xFF)
 *    - [0x1F]       eventCount (0..70)
 *    - [0x20..]     5-byte native events: [typeState, codeLo, codeHi, delayHi, delayLo]
 *                   typeState: 0x81=KeyDown, 0x41=KeyUp, 0x84=MouseDown, 0x44=MouseUp
 *                   delay: 16-bit Big-Endian milliseconds (e.g. 0x00 0x64 = 100ms)
 */

import {
  bitmaskToMouseButton,
  hidUsageToKeyName,
  keyNameToHidUsage,
  mouseButtonToBitmask,
  TRIGGER_BUTTONS,
} from '../core/hid-keycodes.js';
import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  checksumSumTo55,
  crc16Ccitt,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const COMPX_REPORT_ID = 0x08;
const COMPX_CMD = Object.freeze({
  ONLINE_CHECK: 0x03,
  BATTERY_QUERY: 0x04,
  WRITE_EEPROM: 0x07,
  READ_EEPROM: 0x08,
});

const COMPX_EVENT_OP = Object.freeze({
  KEY_DOWN: 0x81,
  KEY_UP: 0x41,
  MOUSE_DOWN: 0x84,
  MOUSE_UP: 0x44,
});

const POLLING_RATE_MAP = Object.freeze({
  125: 0x08,
  250: 0x04,
  500: 0x02,
  1000: 0x01,
  2000: 0x10,
  4000: 0x20,
  8000: 0x40,
});

function loopModeToCompXParam(loopMode, repeatCount = 1) {
  if (loopMode === 'hold_loop' || loopMode === 'hold_finish_loop') return 0xfe;
  if (loopMode === 'toggle') return 0xff;
  if (loopMode === 'repeat_n') return Math.max(1, Math.min(253, Math.round(repeatCount) || 1));
  return 0x01; // once
}

function compXParamToLoopMode(param) {
  if (param === 0xfe) return { loopMode: 'hold_loop', repeatCount: 1 };
  if (param === 0xff) return { loopMode: 'toggle', repeatCount: 1 };
  if (param > 1 && param <= 253) return { loopMode: 'repeat_n', repeatCount: param };
  return { loopMode: 'once', repeatCount: 1 };
}

/**
 * Encodes expanded primitives into ATK / CompX native 384-byte EEPROM macro slot format:
 * [nameLen(1B), name(30B, 0xFF-padded), eventCount(1B), events(N * 5B)].
 */
export function encodeCompXNativeMacroBlock(macro, primitives) {
  const events = [];
  let droppedMoveCount = 0;

  for (const op of primitives) {
    if (op.type === 'delay') {
      if (events.length > 0) {
        events[events.length - 1].delayMs = Math.min(65535, events[events.length - 1].delayMs + op.ms);
      }
      continue;
    }

    if (op.type === 'mouse_move' || op.type === 'mouse_move_abs') {
      droppedMoveCount++;
      continue;
    }

    if (op.type === 'key_down' || op.type === 'key_up') {
      events.push({
        typeState: op.type === 'key_down' ? COMPX_EVENT_OP.KEY_DOWN : COMPX_EVENT_OP.KEY_UP,
        codeLo: keyNameToHidUsage(op.key),
        codeHi: 0x00,
        delayMs: 10, // minimal safe default inter-event delay unless overridden by explicit delay
      });
    } else if (op.type === 'mouse_down' || op.type === 'mouse_up') {
      events.push({
        typeState: op.type === 'mouse_down' ? COMPX_EVENT_OP.MOUSE_DOWN : COMPX_EVENT_OP.MOUSE_UP,
        codeLo: mouseButtonToBitmask(op.button),
        codeHi: 0x00,
        delayMs: 10,
      });
    } else if (op.type === 'wheel') {
      // Skip wheel if not supported by standard 5B key/mouse events
      droppedMoveCount++;
    }
  }

  // Re-pass explicit delays accurately: if an event had an explicit delay right after it, use the exact delay
  const exactEvents = [];
  for (let i = 0; i < primitives.length; i++) {
    const op = primitives[i];
    if (op.type === 'delay' || op.type === 'mouse_move' || op.type === 'mouse_move_abs' || op.type === 'wheel') {
      continue;
    }
    let nextDelay = 0;
    let j = i + 1;
    while (j < primitives.length && primitives[j].type === 'delay') {
      nextDelay = Math.min(65535, nextDelay + primitives[j].ms);
      j++;
    }
    // CompX firmware expects a small non-zero delay (at least 5ms) between events when none is specified
    const delayMs = nextDelay > 0 ? nextDelay : 5;
    if (op.type === 'key_down' || op.type === 'key_up') {
      exactEvents.push({
        typeState: op.type === 'key_down' ? COMPX_EVENT_OP.KEY_DOWN : COMPX_EVENT_OP.KEY_UP,
        codeLo: keyNameToHidUsage(op.key),
        codeHi: 0x00,
        delayMs,
      });
    } else if (op.type === 'mouse_down' || op.type === 'mouse_up') {
      exactEvents.push({
        typeState: op.type === 'mouse_down' ? COMPX_EVENT_OP.MOUSE_DOWN : COMPX_EVENT_OP.MOUSE_UP,
        codeLo: mouseButtonToBitmask(op.button),
        codeHi: 0x00,
        delayMs,
      });
    }
  }

  const capped = exactEvents.slice(0, 70); // CompX 384B slot max 70 events (32 + 70*5 = 382B)
  const nameBytes = new TextEncoder().encode((macro.name || 'Macro').slice(0, 30)).subarray(0, 30);

  // Header (32 bytes: 0x00 nameLen + 0x01..0x1E 30B name padded 0xFF + 0x1F eventCount) + N*5B + 2B 0xFF tail
  const blockLen = 32 + capped.length * 5;
  const bytes = new Uint8Array(blockLen);
  bytes.fill(0xff);
  bytes[0] = nameBytes.length;
  bytes.set(nameBytes, 1);
  bytes[31] = capped.length;

  let ptr = 32;
  for (const ev of capped) {
    bytes[ptr++] = ev.typeState;
    bytes[ptr++] = ev.codeLo & 0xff;
    bytes[ptr++] = ev.codeHi & 0xff;
    bytes[ptr++] = (ev.delayMs >> 8) & 0xff;
    bytes[ptr++] = ev.delayMs & 0xff;
  }

  const crc = crc16Ccitt(bytes);
  return {
    bytes,
    crc,
    eventCount: capped.length,
    truncatedEvents: Math.max(0, exactEvents.length - capped.length),
    droppedMoveCount,
  };
}

export class CompXProtocolAdapter extends BaseProtocolAdapter {
  constructor() {
    super({
      id: 'compx',
      name: '容圆 / CompX 17字节 0x08 原生协议 (ATK/VGN/赛洛斯/由刃/达摩鲨)',
      shortName: 'CompX / ATK',
      reportType: 'output',
      reportSize: 17,
      flashBaseAddr: 0x0300,
      slotStride: 0x0180, // 384 bytes per macro slot (verified on ATK 0x373B/0x11FE)
      maxMacroBytes: 382, // 32B header + 70 * 5B events
      supportsOnboardXYMove: false,
      magic: [0x43, 0x58],
      description:
        '实机验证适配 ATK 8K (0x373B/0x11FE) / VGN / 赛洛斯原生 CompX EEPROM 格式：0x0060 按键表（4字节 0x55 校验，0xFE=按住循环）+ 0x0300 原生 5 字节宏事件流（0x81/0x41 键盘，0x84/0x44 鼠标按键）。',
    });
  }

  _buildEepromWritePacket(addr, payloadBytes, summary) {
    if (payloadBytes.length > 10) {
      throw new Error('CompX 17-byte frame supports at most 10 payload bytes.');
    }
    const frame = new Uint8Array(17);
    frame[0] = COMPX_REPORT_ID;
    frame[1] = COMPX_CMD.WRITE_EEPROM;
    frame[2] = 0x00;
    frame[3] = (addr >> 8) & 0xff;
    frame[4] = addr & 0xff;
    frame[5] = payloadBytes.length & 0xff;
    frame.set(payloadBytes, 6);
    frame[16] = checksumSumTo55(frame, 16);

    return {
      reportId: COMPX_REPORT_ID,
      reportType: this.reportType,
      cmd: 'WRITE_EEPROM',
      address: addr,
      length: payloadBytes.length,
      bytes: frame,
      hex: bytesToHex(frame),
      summary,
    };
  }

  compileMacro(macroInput, options = {}) {
    const { macro, primitives, stats } = expandMacroToHardwarePrimitives(macroInput, options);
    const encoded = encodeCompXNativeMacroBlock(macro, primitives);

    const baseAddr = this.getSlotAddress(macro.slot);
    const packets = [];

    // 1. Write native 32B header + 5-byte events into 0x0300 + slot * 0x180 in 10-byte chunks
    for (let offset = 0; offset < encoded.bytes.length; offset += 10) {
      const slice = encoded.bytes.subarray(offset, offset + 10);
      const addr = baseAddr + offset;
      packets.push(
        this._buildEepromWritePacket(
          addr,
          slice,
          `CompX 原生写宏区 0x${addr.toString(16).padStart(4, '0').toUpperCase()} (${slice.length}B)`
        )
      );
    }

    // 2. Write verified CompX 4-byte button table entry at 0x0060 + hwIndex * 4:
    //    [0x06(Macro), slot, loopParam(0x01..0xFD / 0xFE=hold / 0xFF=toggle), checksum(sum=0x55)]
    const btnIdx = triggerButtonToHwIndex(macro.triggerButton);
    const btnAddr = 0x0060 + btnIdx * 4;
    const loopParam = loopModeToCompXParam(macro.loopMode, macro.repeatCount);
    const btnBody = [0x06, macro.slot & 0xff, loopParam];
    const btnEntry = new Uint8Array([...btnBody, checksumSumTo55(btnBody, 3)]);
    packets.push(
      this._buildEepromWritePacket(
        btnAddr,
        btnEntry,
        `CompX 原生绑定 [${macro.triggerButton}] (0x${btnAddr.toString(16).padStart(4, '0').toUpperCase()}) -> 槽位#${macro.slot} 模式0x${loopParam.toString(16).toUpperCase()}`
      )
    );

    return {
      adapterId: this.id,
      macro,
      primitives,
      stats,
      bytecode: encoded.bytes,
      crc: encoded.crc,
      eventCount: encoded.eventCount,
      truncatedEvents: encoded.truncatedEvents,
      droppedMoveCount: encoded.droppedMoveCount,
      packets,
    };
  }

  /**
   * Decodes directly from the real CompX 0x0300 (384B slot) & 0x0060 (button table) EEPROM map.
   */
  decodeFromFlashImage(flashMap, slot = 0) {
    const base = this.getSlotAddress(slot);
    if (!flashMap.has(base + 31)) return null;

    const eventCount = flashMap.get(base + 31);
    if (eventCount === 0 || eventCount > 70) return null;

    const primitives = [];
    let ptr = base + 32;
    for (let i = 0; i < eventCount; i++) {
      if (!flashMap.has(ptr + 4)) break;
      const typeState = flashMap.get(ptr++);
      const codeLo = flashMap.get(ptr++);
      ptr++; // codeHi
      const delayMs = (flashMap.get(ptr++) << 8) | flashMap.get(ptr++);

      if (typeState === COMPX_EVENT_OP.KEY_DOWN) {
        primitives.push({ type: 'key_down', key: hidUsageToKeyName(codeLo) });
      } else if (typeState === COMPX_EVENT_OP.KEY_UP) {
        primitives.push({ type: 'key_up', key: hidUsageToKeyName(codeLo) });
      } else if (typeState === COMPX_EVENT_OP.MOUSE_DOWN) {
        primitives.push({ type: 'mouse_down', button: bitmaskToMouseButton(codeLo) });
      } else if (typeState === COMPX_EVENT_OP.MOUSE_UP) {
        primitives.push({ type: 'mouse_up', button: bitmaskToMouseButton(codeLo) });
      }
      if (delayMs > 0) {
        primitives.push({ type: 'delay', ms: delayMs });
      }
    }

    // Look up matching button & loop mode from 0x0060 button table
    let triggerButton = 'back';
    let loopMode = 'once';
    let repeatCount = 1;
    for (const btn of TRIGGER_BUTTONS) {
      const addr = 0x0060 + btn.hwIndex * 4;
      if (flashMap.has(addr + 3) && flashMap.get(addr) === 0x06 && flashMap.get(addr + 1) === slot) {
        triggerButton = btn.id;
        const parsedLoop = compXParamToLoopMode(flashMap.get(addr + 2));
        loopMode = parsedLoop.loopMode;
        repeatCount = parsedLoop.repeatCount;
        break;
      }
    }

    const rawSlice = [];
    for (let i = 0; i < 32 + eventCount * 5; i++) {
      rawSlice.push(flashMap.get(base + i) ?? 0xff);
    }

    return {
      version: 1,
      slot,
      triggerButton,
      loopMode,
      repeatCount,
      flags: 0,
      crc: crc16Ccitt(new Uint8Array(rawSlice)),
      byteLength: rawSlice.length,
      primitives,
    };
  }

  buildDpiAndPerformancePackets(perf = {}) {
    const packets = [];
    const pollingHz = Number(perf.pollingRate) || 1000;
    const pollingByte = POLLING_RATE_MAP[pollingHz] ?? 0x01;
    const dpi = Math.max(50, Math.min(30000, Number(perf.dpi) || 1600));
    const dpiStep = Math.round(dpi / 50);
    const lod = Number(perf.lodMm) === 2 ? 0x02 : 0x01;
    const debounce = Math.max(0, Math.min(30, Number(perf.debounceMs) ?? 2));
    const motionSync = perf.motionSync ? 0x01 : 0x00;

    packets.push(
      this._buildEepromWritePacket(
        0x0000,
        new Uint8Array([pollingByte, (0x55 - pollingByte) & 0xff]),
        `CompX 设置回报率 ${pollingHz}Hz (0x0000)`
      )
    );
    packets.push(
      this._buildEepromWritePacket(
        0x000c,
        new Uint8Array([(dpiStep >> 8) & 0xff, dpiStep & 0xff, lod, debounce, motionSync]),
        `CompX 设置 DPI=${dpi}, LOD=${lod}mm, 防抖=${debounce}ms, MotionSync=${motionSync}`
      )
    );
    return packets;
  }

  buildHandshakePackets() {
    const online = new Uint8Array(17);
    online[0] = COMPX_REPORT_ID;
    online[1] = COMPX_CMD.ONLINE_CHECK;
    online[16] = checksumSumTo55(online, 16);

    const battery = new Uint8Array(17);
    battery[0] = COMPX_REPORT_ID;
    battery[1] = COMPX_CMD.BATTERY_QUERY;
    battery[16] = checksumSumTo55(battery, 16);

    return [
      {
        reportId: COMPX_REPORT_ID,
        reportType: this.reportType,
        cmd: 'ONLINE_CHECK',
        bytes: online,
        hex: bytesToHex(online),
        summary: 'ATK / CompX 无线握手与在线检测 (Cmd 0x03)',
      },
      {
        reportId: COMPX_REPORT_ID,
        reportType: this.reportType,
        cmd: 'BATTERY_QUERY',
        bytes: battery,
        hex: bytesToHex(battery),
        summary: 'ATK / CompX 查询电量与固件通信状态 (Cmd 0x04)',
      },
    ];
  }

  buildReadEepromPacket(addr = 0x0000, len = 8) {
    const frame = new Uint8Array(17);
    frame[0] = COMPX_REPORT_ID;
    frame[1] = COMPX_CMD.READ_EEPROM;
    frame[2] = 0x00;
    frame[3] = (addr >> 8) & 0xff;
    frame[4] = addr & 0xff;
    frame[5] = Math.max(1, Math.min(10, len));
    frame[16] = checksumSumTo55(frame, 16);
    return {
      reportId: COMPX_REPORT_ID,
      reportType: this.reportType,
      cmd: 'READ_EEPROM',
      address: addr,
      length: frame[5],
      bytes: frame,
      hex: bytesToHex(frame),
      summary: `ATK / CompX 安全读取板载配置 0x${addr.toString(16).padStart(4, '0').toUpperCase()} (${frame[5]}B)`,
    };
  }

  buildRestoreDefaultButtonsPackets() {
    const defaults = [
      { name: '左键', addr: 0x0060, body: [0x01, 0x01, 0x00] },
      { name: '右键', addr: 0x0064, body: [0x01, 0x02, 0x00] },
      { name: '中键', addr: 0x0068, body: [0x01, 0x04, 0x00] },
      { name: '后退侧键', addr: 0x006c, body: [0x01, 0x08, 0x00] },
      { name: '前进侧键', addr: 0x0070, body: [0x01, 0x10, 0x00] },
    ];
    return defaults.map((d) => {
      const entry = new Uint8Array([...d.body, checksumSumTo55(d.body, 3)]);
      return this._buildEepromWritePacket(
        d.addr,
        entry,
        `恢复 CompX/ATK 默认${d.name} (0x${d.addr.toString(16).padStart(4, '0').toUpperCase()})`
      );
    });
  }

  buildStatusQueryPacket() {
    return this.buildHandshakePackets()[1];
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const b = pkt.bytes;
      if (b.length === 17 && b[0] === COMPX_REPORT_ID && b[1] === COMPX_CMD.WRITE_EEPROM) {
        const sum = b.reduce((acc, v) => (acc + v) & 0xff, 0);
        if (sum !== 0x55) {
          throw new Error(`CompX checksum mismatch: sum=0x${sum.toString(16)}, expected 0x55`);
        }
        const addr = (b[3] << 8) | b[4];
        const len = b[5];
        for (let i = 0; i < len; i++) {
          flashMap.set(addr + i, b[6 + i]);
          written++;
        }
      }
    }
    return written;
  }
}
