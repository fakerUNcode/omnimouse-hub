/**
 * Razer 90-Byte Feature Report Protocol Adapter (VID 0x1532)
 *
 * Implements genuine Razer USB HID Feature Report framing (used by OpenRazer / Synapse):
 * - Report ID: 0x00 (90 bytes payload -> 91 bytes with leading Report ID in internal buffer)
 * - Frame Layout (90 bytes after Report ID):
 *   [0]      status (0x00 = new command)
 *   [1]      transaction_id (0x1F / 0x3F / 0xFF)
 *   [2..3]   remaining_packets (uint16 BE)
 *   [4]      protocol_type (0x00)
 *   [5]      data_size (0..80)
 *   [6]      command_class (e.g. 0x00=Device, 0x04=DPI, 0x07=Power, 0x05=Profile/Macro)
 *   [7]      command_id (e.g. 0x81=Get Firmware Version, 0x80=Get Battery)
 *   [8..87]  arguments (80 bytes)
 *   [88]     crc = XOR(payload[2..87])
 *   [89]     reserved (0x00)
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  encodeStandardOnboardBytecode,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const RAZER_REPORT_ID = 0x00;
const RAZER_MAGIC = [0x52, 0x5a]; // "RZ"

function buildRazer90Frame({ txId = 0x1f, cmdClass, cmdId, args = [] }) {
  const payload = new Uint8Array(90);
  payload[0] = 0x00; // status: new command
  payload[1] = txId & 0xff;
  payload[2] = 0x00;
  payload[3] = 0x00;
  payload[4] = 0x00;
  payload[5] = Math.min(80, args.length) & 0xff;
  payload[6] = cmdClass & 0xff;
  payload[7] = cmdId & 0xff;
  for (let i = 0; i < Math.min(80, args.length); i++) {
    payload[8 + i] = args[i] & 0xff;
  }
  let crc = 0;
  for (let i = 2; i <= 87; i++) {
    crc ^= payload[i];
  }
  payload[88] = crc & 0xff;
  payload[89] = 0x00;

  // Prefix with Report ID 0x00 to conform to UniversalHidTransport convention (subarray(1) strips reportId)
  const full = new Uint8Array(91);
  full[0] = RAZER_REPORT_ID;
  full.set(payload, 1);
  return full;
}

export class RazerProtocolAdapter extends BaseProtocolAdapter {
  constructor() {
    super({
      id: 'razer_hid',
      name: '雷蛇 Razer 90字节 Feature Report 协议 (VID 0x1532)',
      shortName: 'Razer 90B',
      reportType: 'feature',
      reportSize: 91,
      flashBaseAddr: 0x5000,
      slotStride: 0x0400,
      maxMacroBytes: 1024,
      supportsOnboardXYMove: false,
      magic: RAZER_MAGIC,
      description:
        '适配雷蛇 Viper 毒蝰 / DeathAdder 炼狱蝰蛇 / Basilisk 巴塞利斯蛇（VID 0x1532）：标准 90 字节 XOR CRC Feature Report 协议（兼容 OpenRazer 握手检测）；复杂 X/Y 坐标宏通常依赖 Synapse 雷云常驻运行。',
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
    const maxChunk = 72;

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const args = [
        macro.slot & 0xff,
        (addr >> 8) & 0xff,
        addr & 0xff,
        slice.length & 0xff,
        ...slice,
      ];
      const frame = buildRazer90Frame({ cmdClass: 0x05, cmdId: 0x0a, args });
      packets.push({
        reportId: RAZER_REPORT_ID,
        reportType: this.reportType,
        cmd: 'RAZER_WRITE_MACRO',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Razer 90B 写板载宏区 0x${addr.toString(16).toUpperCase()} (${slice.length}B)`,
      });
    }

    const bindFrame = buildRazer90Frame({
      cmdClass: 0x05,
      cmdId: 0x0b,
      args: [
        triggerButtonToHwIndex(macro.triggerButton),
        macro.slot & 0xff,
        bytecode[5],
        (crc >> 8) & 0xff,
        crc & 0xff,
      ],
    });
    packets.push({
      reportId: RAZER_REPORT_ID,
      reportType: this.reportType,
      cmd: 'RAZER_BIND_BUTTON',
      address: baseAddr,
      length: 5,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `Razer 绑定按钮 [${macro.triggerButton}] -> 槽位 #${macro.slot}`,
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

  buildHandshakePackets() {
    // Authentic OpenRazer commands: Get Firmware Version (0x00, 0x81) & Get Battery (0x07, 0x80)
    const fwFrame = buildRazer90Frame({ txId: 0x1f, cmdClass: 0x00, cmdId: 0x81, args: [0, 0] });
    const batFrame = buildRazer90Frame({ txId: 0x1f, cmdClass: 0x07, cmdId: 0x80, args: [0, 0] });
    return [
      {
        reportId: RAZER_REPORT_ID,
        reportType: this.reportType,
        cmd: 'RAZER_GET_FW',
        bytes: fwFrame,
        hex: bytesToHex(fwFrame),
        summary: 'Razer 查询固件版本 (Class 0x00, Cmd 0x81)',
      },
      {
        reportId: RAZER_REPORT_ID,
        reportType: this.reportType,
        cmd: 'RAZER_GET_BATTERY',
        bytes: batFrame,
        hex: bytesToHex(batFrame),
        summary: 'Razer 查询无线电量 (Class 0x07, Cmd 0x80)',
      },
    ];
  }

  buildStatusQueryPacket() {
    return this.buildHandshakePackets()[0];
  }

  buildDpiAndPerformancePackets(perf = {}) {
    const dpiX = Math.max(100, Math.min(35000, Number(perf.dpi) || 1600));
    const dpiY = Math.max(100, Math.min(35000, Number(perf.dpiY) || dpiX));
    // Authentic Razer Set DPI XY command: Class 0x04, Cmd 0x05, args: [varstore=0x01, dpiX_hi, dpiX_lo, dpiY_hi, dpiY_lo, 0, 0]
    const frame = buildRazer90Frame({
      txId: 0x1f,
      cmdClass: 0x04,
      cmdId: 0x05,
      args: [0x01, (dpiX >> 8) & 0xff, dpiX & 0xff, (dpiY >> 8) & 0xff, dpiY & 0xff, 0x00, 0x00],
    });
    return [
      {
        reportId: RAZER_REPORT_ID,
        reportType: this.reportType,
        cmd: 'RAZER_SET_DPI_XY',
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Razer 写板载 DPI: X=${dpiX}, Y=${dpiY} (Class 0x04, Cmd 0x05)`,
      },
    ];
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const f = pkt.bytes;
      if (f.length === 91 && f[0] === RAZER_REPORT_ID && f[7] === 0x05 && f[8] === 0x0a) {
        // Verify Razer XOR CRC over payload[2..87] (f[3..88])
        let crc = 0;
        for (let i = 3; i <= 88; i++) crc ^= f[i];
        if ((crc & 0xff) !== f[89]) {
          throw new Error('Razer 90B XOR CRC mismatch.');
        }
        const addr = (f[10] << 8) | f[11];
        const len = f[12];
        for (let i = 0; i < len; i++) {
          flashMap.set(addr + i, f[13 + i]);
          written++;
        }
      }
    }
    return written;
  }
}
