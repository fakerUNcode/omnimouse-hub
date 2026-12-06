/**
 * Keychron (渴创 VID 0x3434) Launcher 0xFFC1 & QMK/VIA 32-Byte Raw HID Adapter
 *
 * Supports:
 * - Keychron Launcher Mouse Protocol (Usage Page 0xFFC1, Set 0xB5/0xB6, Macro 0xB3/0xB4)
 * - QMK/VIA Dynamic Macro Buffer packets (Usage Page 0xFF60, 32-byte Raw HID, cmd 0x0E)
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  checksumXor,
  encodeStandardOnboardBytecode,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const KC_SET_REPORT_ID = 0xb5;
const KC_MACRO_REPORT_ID = 0xb3;
const KC_MAGIC = [0x4b, 0x43]; // "KC"

export class KeychronViaProtocolAdapter extends BaseProtocolAdapter {
  constructor() {
    super({
      id: 'keychron_via',
      name: '渴创 Keychron Launcher / QMK-VIA 协议 (0x3434)',
      shortName: 'Keychron / VIA',
      reportType: 'output',
      reportSize: 32,
      flashBaseAddr: 0x0800,
      slotStride: 0x0400,
      maxMacroBytes: 1024,
      supportsOnboardXYMove: false, // Standard VIA macro is key/button focused; extended opcode supported with warning
      magic: KC_MAGIC,
      description:
        '适配渴创 M1/M2/M3/M6/M7 鼠标（VID 0x3434, Usage Page 0xFFC1 / 0xFF60），支持 32 字节 Raw HID / Launcher 0xB3-0xB5 板载动态宏烧录。',
    });
  }

  compileMacro(macroInput, options = {}) {
    const { macro, primitives, stats } = expandMacroToHardwarePrimitives(macroInput, options);
    const { bytes: bytecode, crc, droppedMoveCount } = encodeStandardOnboardBytecode(
      this.magic,
      macro,
      primitives,
      { allowXYMove: !options.stripXYMove, allowAbsMove: !options.stripXYMove }
    );

    const baseAddr = this.getSlotAddress(macro.slot);
    const packets = [];
    const maxChunk = 24; // 32B frame: [0]=ID(0xB3), [1]=VIA_CMD(0x0E), [2..3]=offset, [4]=len, [5..28]=data(24B), [29]=slot, [30]=rsv, [31]=chk

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const frame = new Uint8Array(32);
      frame[0] = KC_MACRO_REPORT_ID;
      frame[1] = 0x0e; // VIA id_dynamic_keymap_macro_set_buffer
      frame[2] = (addr >> 8) & 0xff;
      frame[3] = addr & 0xff;
      frame[4] = slice.length & 0xff;
      frame.set(slice, 5);
      frame[29] = macro.slot & 0xff;
      frame[31] = checksumXor(frame, 31);

      packets.push({
        reportId: KC_MACRO_REPORT_ID,
        reportType: this.reportType,
        cmd: 'VIA_MACRO_SET_BUFFER',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Keychron/VIA 32B写动态宏缓冲 0x${addr.toString(16).toUpperCase()} (${slice.length}B)`,
      });
    }

    // Bind button via 0xB5 Set Report
    const bindFrame = new Uint8Array(32);
    bindFrame[0] = KC_SET_REPORT_ID;
    bindFrame[1] = 0x05; // Set Keycode/Macro Binding
    bindFrame[2] = triggerButtonToHwIndex(macro.triggerButton);
    bindFrame[3] = 0x77; // QK_MACRO_0 high byte
    bindFrame[4] = macro.slot & 0xff;
    bindFrame[5] = bytecode[5];
    bindFrame[31] = checksumXor(bindFrame, 31);
    packets.push({
      reportId: KC_SET_REPORT_ID,
      reportType: this.reportType,
      cmd: 'KC_BIND_MACRO_KEY',
      address: 0x0700 + triggerButtonToHwIndex(macro.triggerButton),
      length: 4,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `Keychron 绑定按钮 [${macro.triggerButton}] -> QK_MACRO(${macro.slot})`,
    });

    return {
      adapterId: this.id,
      macro,
      primitives,
      stats,
      bytecode,
      crc,
      droppedMoveCount,
      packets,
    };
  }

  buildDpiAndPerformancePackets(perf = {}) {
    const dpi = Math.max(50, Math.min(30000, Number(perf.dpi) || 1600));
    const pollingHz = Number(perf.pollingRate) || 1000;
    const frame = new Uint8Array(32);
    frame[0] = KC_SET_REPORT_ID;
    frame[1] = 0x10;
    frame[2] = (dpi >> 8) & 0xff;
    frame[3] = dpi & 0xff;
    frame[4] = (pollingHz >> 8) & 0xff;
    frame[5] = pollingHz & 0xff;
    frame[6] = Number(perf.lodMm) === 2 ? 2 : 1;
    frame[7] = Math.max(0, Math.min(30, Number(perf.debounceMs) ?? 2));
    frame[31] = checksumXor(frame, 31);
    return [
      {
        reportId: KC_SET_REPORT_ID,
        reportType: this.reportType,
        cmd: 'KC_SET_PERF',
        address: 0x0600,
        length: 6,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Keychron 写性能参数: DPI=${dpi}, 回报率=${pollingHz}Hz`,
      },
    ];
  }

  buildStatusQueryPacket() {
    const frame = new Uint8Array(32);
    frame[0] = KC_MACRO_REPORT_ID;
    frame[1] = 0x01; // VIA protocol version / device query
    frame[31] = checksumXor(frame, 31);
    return {
      reportId: KC_MACRO_REPORT_ID,
      reportType: this.reportType,
      cmd: 'KC_QUERY_VERSION',
      bytes: frame,
      hex: bytesToHex(frame),
      summary: 'Keychron/VIA 查询协议版本与板载宏槽位容量',
    };
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const f = pkt.bytes;
      if (f[0] === KC_MACRO_REPORT_ID && f[1] === 0x0e && f.length === 32) {
        if (f[31] !== checksumXor(f, 31)) {
          throw new Error('Keychron/VIA packet checksum mismatch.');
        }
        const addr = (f[2] << 8) | f[3];
        const len = f[4];
        for (let i = 0; i < len; i++) {
          flashMap.set(addr + i, f[5 + i]);
          written++;
        }
      }
    }
    return written;
  }
}
