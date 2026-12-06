/**
 * Rapoo (雷柏) Reference Protocol Adapter (VID 0x24AE, A Hub / V+Wireless)
 *
 * Reference standard for full onboard macro features:
 * - Native Keyboard, Mouse Buttons, Scroll Wheel, and Relative X/Y Movement (dx, dy)
 * - All 5 loop modes (once, repeat_n, hold_loop, hold_finish_loop, toggle)
 * - Upper onboard Flash macro region starting at 0xFC00 (per reverse-engineered VT-series layout)
 * - 64-byte HID Feature/Output Report frames (Report ID 0x08) with CRC/sum verification
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  checksumSumTo55,
  encodeStandardOnboardBytecode,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const RAPOO_REPORT_ID = 0x08;
const RAPOO_MAGIC = [0x52, 0x50]; // "RP"
const RAPOO_CMD = Object.freeze({
  STATUS_QUERY: 0x01,
  WRITE_FLASH_CHUNK: 0x12,
  BIND_BUTTON_MACRO: 0x15,
  COMMIT_FLASH: 0x16,
  SET_PERFORMANCE: 0x20,
});

export class RapooProtocolAdapter extends BaseProtocolAdapter {
  constructor() {
    super({
      id: 'rapoo',
      name: '雷柏 Rapoo A Hub / V+Wireless 协议 (参考标准)',
      shortName: 'Rapoo 0x24AE',
      reportType: 'feature',
      reportSize: 64,
      flashBaseAddr: 0xfc00,
      slotStride: 0x0800, // 2KB stride per slot in 24-bit flash space (0x00FC00..0x013BFF)
      maxMacroBytes: 2048,
      supportsOnboardXYMove: true,
      magic: RAPOO_MAGIC,
      description:
        '以雷柏 VT 系列（VID 0x24AE）板载宏引擎为参考标准：完整支持 X/Y 相对位移、键鼠按键、滚轮、精确/随机延时及 5 种循环触发模式，写入 0xFC00+ 板载 Flash 区后可完全脱离驱动运行。',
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
    const maxChunk = 53; // 64B packet: [0]=ID, [1]=CMD, [2]=SLOT, [3..5]=24-bit ADDR, [6]=LEN, [7..59]=DATA(53B), [60..62]=RSV, [63]=CHK

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const frame = new Uint8Array(64);
      frame[0] = RAPOO_REPORT_ID;
      frame[1] = RAPOO_CMD.WRITE_FLASH_CHUNK;
      frame[2] = macro.slot & 0xff;
      frame[3] = (addr >> 16) & 0xff;
      frame[4] = (addr >> 8) & 0xff;
      frame[5] = addr & 0xff;
      frame[6] = slice.length & 0xff;
      frame.set(slice, 7);
      frame[63] = checksumSumTo55(frame, 63);

      packets.push({
        reportId: RAPOO_REPORT_ID,
        reportType: this.reportType,
        cmd: 'WRITE_FLASH_CHUNK',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `写入雷柏板载宏区 0x${addr.toString(16).toUpperCase()} (${slice.length}B)`,
      });
    }

    // Bind physical trigger button to this onboard macro slot
    const bindFrame = new Uint8Array(64);
    bindFrame[0] = RAPOO_REPORT_ID;
    bindFrame[1] = RAPOO_CMD.BIND_BUTTON_MACRO;
    bindFrame[2] = triggerButtonToHwIndex(macro.triggerButton);
    bindFrame[3] = 0x06; // Function type: Onboard Macro
    bindFrame[4] = macro.slot & 0xff;
    bindFrame[5] = bytecode[5]; // loopMode code
    bindFrame[6] = macro.repeatCount & 0xff;
    bindFrame[63] = checksumSumTo55(bindFrame, 63);
    packets.push({
      reportId: RAPOO_REPORT_ID,
      reportType: this.reportType,
      cmd: 'BIND_BUTTON_MACRO',
      address: 0xfb00 + triggerButtonToHwIndex(macro.triggerButton),
      length: 5,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `绑定物理键 [${macro.triggerButton}] -> 板载宏槽位 #${macro.slot}`,
    });

    // Commit Flash to non-volatile storage so driver can be closed
    const commitFrame = new Uint8Array(64);
    commitFrame[0] = RAPOO_REPORT_ID;
    commitFrame[1] = RAPOO_CMD.COMMIT_FLASH;
    commitFrame[2] = macro.slot & 0xff;
    commitFrame[3] = (crc >> 8) & 0xff;
    commitFrame[4] = crc & 0xff;
    commitFrame[63] = checksumSumTo55(commitFrame, 63);
    packets.push({
      reportId: RAPOO_REPORT_ID,
      reportType: this.reportType,
      cmd: 'COMMIT_FLASH',
      address: baseAddr,
      length: 0,
      bytes: commitFrame,
      hex: bytesToHex(commitFrame),
      summary: `提交板载 Flash 持久化 (CRC16=0x${crc.toString(16).padStart(4, '0').toUpperCase()})`,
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
    const dpiY = Math.max(50, Math.min(30000, Number(perf.dpiY) || dpi));
    const pollingHz = Number(perf.pollingRate) || 1000;
    const lodMm = Number(perf.lodMm) === 2 ? 2 : 1;
    const debounceMs = Math.max(0, Math.min(30, Number(perf.debounceMs) ?? 2));
    const motionSync = perf.motionSync ? 1 : 0;
    const rippleControl = perf.rippleControl ? 1 : 0;

    const frame = new Uint8Array(64);
    frame[0] = RAPOO_REPORT_ID;
    frame[1] = RAPOO_CMD.SET_PERFORMANCE;
    frame[2] = (dpi >> 8) & 0xff;
    frame[3] = dpi & 0xff;
    frame[4] = (dpiY >> 8) & 0xff;
    frame[5] = dpiY & 0xff;
    frame[6] = (pollingHz >> 8) & 0xff;
    frame[7] = pollingHz & 0xff;
    frame[8] = lodMm;
    frame[9] = debounceMs;
    frame[10] = (motionSync << 0) | (rippleControl << 1);
    frame[63] = checksumSumTo55(frame, 63);

    return [
      {
        reportId: RAPOO_REPORT_ID,
        reportType: this.reportType,
        cmd: 'SET_PERFORMANCE',
        address: 0xfa00,
        length: 9,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `写入雷柏性能参数: DPI=${dpi}/${dpiY}, 回报率=${pollingHz}Hz, LOD=${lodMm}mm, 防抖=${debounceMs}ms`,
      },
    ];
  }

  buildHandshakePackets() {
    return [this.buildStatusQueryPacket()];
  }

  buildStatusQueryPacket() {
    const frame = new Uint8Array(64);
    frame[0] = RAPOO_REPORT_ID;
    frame[1] = RAPOO_CMD.STATUS_QUERY;
    frame[63] = checksumSumTo55(frame, 63);
    return {
      reportId: RAPOO_REPORT_ID,
      reportType: this.reportType,
      responseReportId: 0x08,
      cmd: 'STATUS_QUERY',
      bytes: frame,
      hex: bytesToHex(frame),
      summary: '查询雷柏鼠标电量与板载状态',
    };
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const b = pkt.bytes;
      if (b[0] === RAPOO_REPORT_ID && b[1] === RAPOO_CMD.WRITE_FLASH_CHUNK) {
        const expectedChk = checksumSumTo55(b, 63);
        if (b[63] !== expectedChk) {
          throw new Error('Rapoo packet checksum verification failed.');
        }
        const addr = (b[3] << 16) | (b[4] << 8) | b[5];
        const len = b[6];
        for (let i = 0; i < len; i++) {
          flashMap.set(addr + i, b[7 + i]);
          written++;
        }
      }
    }
    return written;
  }
}
