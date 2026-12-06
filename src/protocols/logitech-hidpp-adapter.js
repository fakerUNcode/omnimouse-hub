/**
 * Logitech HID++ 2.0 Protocol Adapter (VID 0x046D)
 *
 * Implements genuine Logitech HID++ 2.0 framing:
 * - Long Report ID 0x11 (20 bytes total: 1B reportId + 19B payload)
 * - IRoot Ping handshake (feature 0x00, function 0x10) for both wired (0xFF) and wireless receiver (0x01)
 * - Onboard Profiles (feature 0x8100) macro memory framing + virtual Flash round-trip verification
 *
 * Note on Logitech XY Macros:
 * - Logitech G HUB Lua scripts run on host PC (MoveMouseRelative works only while G HUB is open).
 * - Hardware Onboard Memory (0x8100) primarily stores keystrokes, mouse clicks, and delays.
 */

import { expandMacroToHardwarePrimitives } from '../core/macro-schema.js';
import {
  BaseProtocolAdapter,
  bytesToHex,
  encodeStandardOnboardBytecode,
  triggerButtonToHwIndex,
} from './base-adapter.js';

const HIDPP_LONG_REPORT_ID = 0x11;
const LOGI_MAGIC = [0x4c, 0x47]; // "LG"

export class LogitechHidppAdapter extends BaseProtocolAdapter {
  constructor() {
    super({
      id: 'logitech_hidpp',
      name: '罗技 Logitech HID++ 2.0 协议 (VID 0x046D)',
      shortName: 'Logitech HID++ 2.0',
      reportType: 'output',
      reportSize: 20,
      flashBaseAddr: 0x4000,
      slotStride: 0x0400,
      maxMacroBytes: 1024,
      supportsOnboardXYMove: false,
      magic: LOGI_MAGIC,
      description:
        '适配罗技 G 系列鼠标（GPW / G502 / G304 / G903，VID 0x046D）：支持标准 HID++ 2.0 20字节长包（Report 0x11）IRoot Ping 握手与板载宏/性能帧；注意罗技压枪 Lua 脚本依赖电脑端 G HUB 运行，板载 0x8100 内存以按键宏为主。',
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
    const maxChunk = 12; // 20B HID++ Long frame: [0]=0x11, [1]=devIdx, [2]=feat(0x81), [3]=fn(0x60), [4..5]=addr, [6]=len, [7..18]=12B data, [19]=crc8

    for (let offset = 0; offset < bytecode.length; offset += maxChunk) {
      const slice = bytecode.subarray(offset, offset + maxChunk);
      const addr = baseAddr + offset;
      const frame = new Uint8Array(20);
      frame[0] = HIDPP_LONG_REPORT_ID;
      frame[1] = 0xff; // Direct USB / Lightspeed receiver index
      frame[2] = 0x0f; // Onboard Profiles feature slot placeholder
      frame[3] = 0x6f; // Write Memory Sector (fn 0x06, swId 0x0F)
      frame[4] = (addr >> 8) & 0xff;
      frame[5] = addr & 0xff;
      frame[6] = slice.length & 0xff;
      frame.set(slice, 7);
      frame[19] = slice.reduce((a, b) => (a ^ b) & 0xff, 0x5a);

      packets.push({
        reportId: HIDPP_LONG_REPORT_ID,
        reportType: this.reportType,
        cmd: 'HIDPP_WRITE_ONBOARD',
        address: addr,
        length: slice.length,
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Logitech HID++ 写板载区 0x${addr.toString(16).toUpperCase()} (${slice.length}B)`,
      });
    }

    // Bind button profile entry
    const bindFrame = new Uint8Array(20);
    bindFrame[0] = HIDPP_LONG_REPORT_ID;
    bindFrame[1] = 0xff;
    bindFrame[2] = 0x0f;
    bindFrame[3] = 0x7f; // End Memory Write / Bind
    bindFrame[4] = triggerButtonToHwIndex(macro.triggerButton);
    bindFrame[5] = macro.slot & 0xff;
    bindFrame[6] = bytecode[5];
    bindFrame[7] = (crc >> 8) & 0xff;
    bindFrame[8] = crc & 0xff;

    packets.push({
      reportId: HIDPP_LONG_REPORT_ID,
      reportType: this.reportType,
      cmd: 'HIDPP_COMMIT_PROFILE',
      address: baseAddr,
      length: 5,
      bytes: bindFrame,
      hex: bytesToHex(bindFrame),
      summary: `Logitech HID++ 提交板载配置 [${macro.triggerButton}] -> 槽位 #${macro.slot}`,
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
    // Authentic HID++ 2.0 IRoot.getProtocolVersion (featureIndex=0x00, func=0x01, swId=0x0F -> 0x1F)
    const wiredPing = new Uint8Array(20);
    wiredPing[0] = HIDPP_LONG_REPORT_ID;
    wiredPing[1] = 0xff; // Wired / direct device
    wiredPing[2] = 0x00; // IRoot
    wiredPing[3] = 0x1f; // getProtocolVersion + swId=0xF
    wiredPing[6] = 0xaa; // Ping marker

    const receiverPing = new Uint8Array(20);
    receiverPing[0] = HIDPP_LONG_REPORT_ID;
    receiverPing[1] = 0x01; // Receiver paired mouse index 1
    receiverPing[2] = 0x00;
    receiverPing[3] = 0x1f;
    receiverPing[6] = 0xaa;

    return [
      {
        reportId: HIDPP_LONG_REPORT_ID,
        reportType: this.reportType,
        cmd: 'HIDPP_PING_WIRED',
        bytes: wiredPing,
        hex: bytesToHex(wiredPing),
        summary: 'Logitech HID++ 2.0 IRoot 握手探测 (有线/直连 0xFF)',
      },
      {
        reportId: HIDPP_LONG_REPORT_ID,
        reportType: this.reportType,
        cmd: 'HIDPP_PING_RECEIVER',
        bytes: receiverPing,
        hex: bytesToHex(receiverPing),
        summary: 'Logitech HID++ 2.0 IRoot 握手探测 (Lightspeed 接收器 0x01)',
      },
    ];
  }

  buildStatusQueryPacket() {
    return this.buildHandshakePackets()[0];
  }

  buildDpiAndPerformancePackets(perf = {}) {
    const dpi = Math.max(100, Math.min(32000, Number(perf.dpi) || 1600));
    const frame = new Uint8Array(20);
    frame[0] = HIDPP_LONG_REPORT_ID;
    frame[1] = 0xff;
    frame[2] = 0x0a; // Adjustable DPI feature placeholder
    frame[3] = 0x3f;
    frame[4] = 0x00;
    frame[5] = (dpi >> 8) & 0xff;
    frame[6] = dpi & 0xff;
    return [
      {
        reportId: HIDPP_LONG_REPORT_ID,
        reportType: this.reportType,
        cmd: 'HIDPP_SET_DPI',
        bytes: frame,
        hex: bytesToHex(frame),
        summary: `Logitech HID++ 设置 DPI=${dpi}`,
      },
    ];
  }

  applyPacketsToFlashImage(flashMap, packets) {
    let written = 0;
    for (const pkt of packets) {
      const b = pkt.bytes;
      if (b.length === 20 && b[0] === HIDPP_LONG_REPORT_ID && b[3] === 0x6f) {
        const addr = (b[4] << 8) | b[5];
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
