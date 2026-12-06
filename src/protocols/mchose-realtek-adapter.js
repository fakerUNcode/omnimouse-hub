/**
 * MCHOSE (迈从) / Realtek Multi-Interface HID Protocol Adapter
 *
 * Based on reverse-engineered MCHOSE / Realtek WebHID stack (Usage Pages 0xFF01 / 0xFF0B):
 * - Short control frames: 20-byte Feature Report ID 0x11
 * - Long config/macro frames: 64-byte Feature Report ID 0x12
 * - Optional byte-wise XOR 0xFF framing used on Realtek/MCHOSE firmware variants
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  checksumXor,
  encodeStandardOnboardBytecode,
  invertBytesXorFF,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const REPORT_SHORT = 0x11;
const REPORT_LONG = 0x12;
const MCHOSE_MAGIC = [0x4d, 0x43]; // "MC"

export class MchoseRealtekProtocolAdapter extends BaseProtocolAdapter {
  constructor({ useXorInvert = true } = {}) {
    super({
      id: 'mchose_realtek',
      name: '迈从 MCHOSE / Realtek 瑞昱协议 (0x11 短包 / 0x12 64B 长包)',
      shortName: 'MCHOSE / Realtek',
      reportType: 'feature',
      reportSize: 64,
      flashBaseAddr: 0x2000,
      slotStride: 0x0600,
      maxMacroBytes: 1536,
      supportsOnboardXYMove: true,
      magic: MCHOSE_MAGIC,
      description:
        '适配迈从 A5/A7/L7/K7 等瑞昱方案鼠标：Usage Page 0xFF01/0xFF0B，20 字节短指令 (0x11) + 64 字节长宏指令 (0x12)，支持 ^0xFF 按位取反帧校验。',
    });
    this.useXorInvert = useXorInvert;
  }

  _wrapPayload(reportId, rawPayload) {
    const encoded = this.useXorInvert ? invertBytesXorFF(rawPayload) : rawPayload;
    const frame = new Uint8Array(1 + encoded.length);
    frame[0] = reportId;
    frame.set(encoded, 1);
    return frame;
  }

  _unwrapPayload(frame) {
    const body = frame.subarray(1);
    return this.useXorInvert ? invertBytesXorFF(body) : body;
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
    const maxChunk = 56; // 63 payload bytes: [0]=cmd, [1]=slot, [2..3]=addr, [4]=len, [5..60]=data(56B), [61]=rsv, [62]=xor

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const payload = new Uint8Array(63);
      payload[0] = 0x31; // Write Macro Chunk
      payload[1] = macro.slot & 0xff;
      payload[2] = (addr >> 8) & 0xff;
      payload[3] = addr & 0xff;
      payload[4] = slice.length & 0xff;
      payload.set(slice, 5);
      payload[62] = checksumXor(payload, 62);

      const frame = this._wrapPayload(REPORT_LONG, payload);
      packets.push({
        reportId: REPORT_LONG,
        reportType: this.reportType,
        padByte: this.useXorInvert ? 0xff : 0x00,
        cmd: 'REALTEK_WRITE_MACRO',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `迈从/Realtek 64B长包写宏 0x${addr.toString(16).toUpperCase()} (${slice.length}B${this.useXorInvert ? ', ^0xFF' : ''})`,
      });
    }

    // Bind button via 20-byte short report 0x11
    const shortPayload = new Uint8Array(19);
    shortPayload[0] = 0x22; // Bind Button
    shortPayload[1] = triggerButtonToHwIndex(macro.triggerButton);
    shortPayload[2] = 0x06; // Macro function
    shortPayload[3] = macro.slot & 0xff;
    shortPayload[4] = bytecode[5];
    shortPayload[5] = macro.repeatCount & 0xff;
    shortPayload[18] = checksumXor(shortPayload, 18);
    const bindFrame = this._wrapPayload(REPORT_SHORT, shortPayload);
    packets.push({
      reportId: REPORT_SHORT,
      reportType: this.reportType,
      padByte: this.useXorInvert ? 0xff : 0x00,
      cmd: 'REALTEK_BIND_BUTTON',
      address: 0x1f00 + triggerButtonToHwIndex(macro.triggerButton),
      length: 6,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `迈从 20B短包绑定按键 [${macro.triggerButton}] -> 槽位 #${macro.slot}`,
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
    const lod = Number(perf.lodMm) === 2 ? 2 : 1;
    const debounce = Math.max(0, Math.min(30, Number(perf.debounceMs) ?? 2));

    const payload = new Uint8Array(19);
    payload[0] = 0x10; // Set Performance
    payload[1] = (dpi >> 8) & 0xff;
    payload[2] = dpi & 0xff;
    payload[3] = (pollingHz >> 8) & 0xff;
    payload[4] = pollingHz & 0xff;
    payload[5] = lod;
    payload[6] = debounce;
    payload[7] = perf.motionSync ? 1 : 0;
    payload[18] = checksumXor(payload, 18);

    const frame = this._wrapPayload(REPORT_SHORT, payload);
    return [
      {
        reportId: REPORT_SHORT,
        reportType: this.reportType,
        padByte: this.useXorInvert ? 0xff : 0x00,
        cmd: 'REALTEK_SET_PERF',
        address: 0x1e00,
        length: 8,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `迈从 20B短包写性能: DPI=${dpi}, 回报率=${pollingHz}Hz, LOD=${lod}mm`,
      },
    ];
  }

  buildStatusQueryPacket() {
    const payload = new Uint8Array(19);
    payload[0] = 0x05; // Query battery & firmware
    payload[18] = checksumXor(payload, 18);
    const frame = this._wrapPayload(REPORT_SHORT, payload);
    return {
      reportId: REPORT_SHORT,
      reportType: this.reportType,
      padByte: this.useXorInvert ? 0xff : 0x00,
      cmd: 'REALTEK_QUERY',
      bytes: frame,
      hex: bytesToHex(frame),
      summary: '迈从/Realtek 20B短包查询电量与固件版本',
    };
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const f = pkt.bytes;
      if (f[0] === REPORT_LONG && f.length === 64) {
        const payload = this._unwrapPayload(f);
        if (payload[0] === 0x31) {
          const expected = checksumXor(payload, 62);
          if (payload[62] !== expected) {
            throw new Error('MCHOSE/Realtek XOR checksum mismatch.');
          }
          const addr = (payload[2] << 8) | payload[3];
          const len = payload[4];
          for (let i = 0; i < len; i++) {
            flashMap.set(addr + i, payload[5 + i]);
            written++;
          }
        }
      }
    }
    return written;
  }
}
