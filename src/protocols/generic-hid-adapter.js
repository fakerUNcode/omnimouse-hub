/**
 * Configurable Generic 64-Byte Vendor HID Adapter
 *
 * Targets Beken BK3633, Telink TLSR825x/827x, HiSilicon NearLink (星闪 BS25/BS28),
 * and SinoWealth (中颖) OEM mice across:
 * 前行者 (EWEADN), 狼蛛 (AULA), 达尔优 (Dareu), 贱驴 (JamesDonkey), and custom DIY mice.
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  checksumSumTo55,
  checksumXor,
  encodeStandardOnboardBytecode,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const GENERIC_MAGIC = [0x47, 0x48]; // "GH"

export class GenericHidProtocolAdapter extends BaseProtocolAdapter {
  constructor(config = {}) {
    super({
      id: 'generic_hid',
      name: '通用 64B Vendor HID 协议 (博通/泰凌微/星闪/中颖: 狼蛛/达尔优/前行者/贱驴)',
      shortName: 'Generic 64B HID',
      reportType: config.reportType || 'output',
      reportSize: 64,
      flashBaseAddr: config.flashBaseAddr ?? 0x1000,
      slotStride: 0x0400,
      maxMacroBytes: 1024,
      supportsOnboardXYMove: true,
      magic: GENERIC_MAGIC,
      description:
        '面向博通 BK3633、泰凌微、华为星闪（NearLink）及中颖方案的可配置 64 字节通用 HID 协议，支持自定义 Report ID、Flash 基址与校验方式。',
    });
    this.reportId = config.reportId ?? 0x04;
    this.checksumMode = config.checksumMode || 'sum_55'; // 'sum_55' | 'xor'
  }

  _calcChecksum(frame, len) {
    return this.checksumMode === 'xor' ? checksumXor(frame, len) : checksumSumTo55(frame, len);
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
    const maxChunk = 54;

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const frame = new Uint8Array(64);
      frame[0] = this.reportId;
      frame[1] = 0x20; // Generic Write Flash
      frame[2] = macro.slot & 0xff;
      frame[3] = (addr >> 8) & 0xff;
      frame[4] = addr & 0xff;
      frame[5] = slice.length & 0xff;
      frame.set(slice, 6);
      frame[63] = this._calcChecksum(frame, 63);

      packets.push({
        reportId: this.reportId,
        reportType: this.reportType,
        cmd: 'GENERIC_WRITE_FLASH',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `通用64B HID写板载区 0x${addr.toString(16).toUpperCase()} (${slice.length}B)`,
      });
    }

    const bindFrame = new Uint8Array(64);
    bindFrame[0] = this.reportId;
    bindFrame[1] = 0x21; // Generic Bind Button
    bindFrame[2] = triggerButtonToHwIndex(macro.triggerButton);
    bindFrame[3] = 0x06;
    bindFrame[4] = macro.slot & 0xff;
    bindFrame[5] = bytecode[5];
    bindFrame[6] = macro.repeatCount & 0xff;
    bindFrame[63] = this._calcChecksum(bindFrame, 63);
    packets.push({
      reportId: this.reportId,
      reportType: this.reportType,
      cmd: 'GENERIC_BIND_BUTTON',
      address: 0x0f00 + triggerButtonToHwIndex(macro.triggerButton),
      length: 5,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `通用64B HID绑定键 [${macro.triggerButton}] -> 宏槽位 #${macro.slot}`,
    });

    const commitFrame = new Uint8Array(64);
    commitFrame[0] = this.reportId;
    commitFrame[1] = 0x22; // Commit
    commitFrame[2] = macro.slot & 0xff;
    commitFrame[3] = (crc >> 8) & 0xff;
    commitFrame[4] = crc & 0xff;
    commitFrame[63] = this._calcChecksum(commitFrame, 63);
    packets.push({
      reportId: this.reportId,
      reportType: this.reportType,
      cmd: 'GENERIC_COMMIT',
      address: baseAddr,
      length: 0,
      bytes: commitFrame,
      hex: bytesToHex(commitFrame),
      summary: `通用64B HID提交持久化 (CRC16=0x${crc.toString(16).padStart(4, '0').toUpperCase()})`,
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
    const frame = new Uint8Array(64);
    frame[0] = this.reportId;
    frame[1] = 0x30;
    frame[2] = (dpi >> 8) & 0xff;
    frame[3] = dpi & 0xff;
    frame[4] = (pollingHz >> 8) & 0xff;
    frame[5] = pollingHz & 0xff;
    frame[6] = Number(perf.lodMm) === 2 ? 2 : 1;
    frame[7] = Math.max(0, Math.min(30, Number(perf.debounceMs) ?? 2));
    frame[8] = perf.motionSync ? 1 : 0;
    frame[63] = this._calcChecksum(frame, 63);
    return [
      {
        reportId: this.reportId,
        reportType: this.reportType,
        cmd: 'GENERIC_SET_PERF',
        address: 0x0e00,
        length: 7,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `通用64B HID写性能参数: DPI=${dpi}, 回报率=${pollingHz}Hz`,
      },
    ];
  }

  buildStatusQueryPacket() {
    const frame = new Uint8Array(64);
    frame[0] = this.reportId;
    frame[1] = 0x01;
    frame[63] = this._calcChecksum(frame, 63);
    return {
      reportId: this.reportId,
      reportType: this.reportType,
      cmd: 'GENERIC_QUERY',
      bytes: frame,
      hex: bytesToHex(frame),
      summary: '通用64B HID查询设备信息与电量',
    };
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const f = pkt.bytes;
      if (f[0] === this.reportId && f[1] === 0x20 && f.length === 64) {
        if (f[63] !== this._calcChecksum(f, 63)) {
          throw new Error('Generic HID packet checksum mismatch.');
        }
        const addr = (f[3] << 8) | f[4];
        const len = f[5];
        for (let i = 0; i < len; i++) {
          flashMap.set(addr + i, f[6 + i]);
          written++;
        }
      }
    }
    return written;
  }
}
