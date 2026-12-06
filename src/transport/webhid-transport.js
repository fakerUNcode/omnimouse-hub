/**
 * Dual-Mode HID Transport Layer with Automatic HID Descriptor Introspection & Hardware ACK Verification
 *
 * Fixes real-world ATK / CompX / Rapoo / MCHOSE / Keychron WebHID issues:
 * 1. Inspects device.collections to detect exact Output vs Feature Report channels & exact byte lengths
 *    (eliminates "Failed to write the feature report" when a mouse uses Output Report 0x08 like ATK/CompX).
 * 2. Automatically switches to the writable vendor HID interface (usagePage >= 0xFF00) if multiple
 *    interfaces of the same VID/PID are authorized.
 * 3. Runs protocol handshake (0x03/0x04) & waits for real inputreport hardware ACKs with pacing/retries.
 * 4. Produces actionable plain-Chinese diagnostic reports when hardware rejects or misses packets.
 */

import { getAllWebHidFilters } from '../core/vendor-registry.js';
import { bytesToHex } from '../protocols/base-adapter.js';
import {
  autoDetectBrandForHidDevice,
  autoSelectAdapterForHidDevice,
} from '../protocols/index.js';

function calcReportByteLength(reportInfo) {
  if (!reportInfo || !Array.isArray(reportInfo.items)) return 0;
  let totalBits = 0;
  for (const item of reportInfo.items) {
    totalBits += (item.reportSize || 0) * (item.reportCount || 0);
  }
  return Math.ceil(totalBits / 8);
}

/**
 * Inspects a WebHID device's collections to map all available Output/Feature/Input reports.
 */
export function inspectHidDeviceDescriptor(device) {
  const collections = device?.collections || [];
  const outputReports = [];
  const featureReports = [];
  const inputReports = [];
  const usagePages = [];

  for (const col of collections) {
    usagePages.push({ usagePage: col.usagePage, usage: col.usage });
    for (const r of col.outputReports || []) {
      outputReports.push({
        reportId: r.reportId,
        byteLength: calcReportByteLength(r),
        usagePage: col.usagePage,
        usage: col.usage,
      });
    }
    for (const r of col.featureReports || []) {
      featureReports.push({
        reportId: r.reportId,
        byteLength: calcReportByteLength(r),
        usagePage: col.usagePage,
        usage: col.usage,
      });
    }
    for (const r of col.inputReports || []) {
      inputReports.push({
        reportId: r.reportId,
        byteLength: calcReportByteLength(r),
        usagePage: col.usagePage,
        usage: col.usage,
      });
    }
  }

  const hasVendorCollection = usagePages.some((u) => u.usagePage >= 0xff00);
  const vendorOutputReports = outputReports.filter((r) => r.usagePage >= 0xff00);
  const vendorFeatureReports = featureReports.filter((r) => r.usagePage >= 0xff00);
  const hasWritableVendorChannel = vendorOutputReports.length > 0 || vendorFeatureReports.length > 0;
  const hasWritableChannel = outputReports.length > 0 || featureReports.length > 0;

  return {
    productName: device?.productName || 'USB Mouse',
    vendorId: device?.vendorId ?? 0,
    productId: device?.productId ?? 0,
    usagePages,
    outputReports,
    featureReports,
    inputReports,
    vendorOutputReports,
    vendorFeatureReports,
    hasVendorCollection,
    hasWritableVendorChannel,
    hasWritableChannel,
  };
}

/**
 * Scores candidate HID interfaces for the same physical mouse so we always pick
 * the real writable vendor configuration channel instead of a protected mouse/keyboard interface.
 */
function scoreDeviceInterface(device) {
  const info = inspectHidDeviceDescriptor(device);
  let score = 0;
  if (info.hasWritableVendorChannel) score += 120;
  if (info.usagePages.some((u) => u.usagePage === 0xff02)) score += 100;
  if (info.usagePages.some((u) => u.usagePage === 0xffc1 || u.usagePage === 0xff60)) score += 90;
  if (info.usagePages.some((u) => u.usagePage === 0xff0b || u.usagePage === 0xff01)) score += 85;
  if (info.usagePages.some((u) => u.usagePage >= 0xff00)) score += 60;
  if (info.vendorOutputReports.some((r) => r.reportId === 0x08 || r.reportId === 0x11)) score += 50;
  if (
    info.vendorFeatureReports.some(
      (r) => r.reportId === 0x08 || r.reportId === 0x11 || r.reportId === 0x12 || r.byteLength >= 90
    )
  ) {
    score += 45;
  }
  // Heavily penalize protected standard HID collections (Mouse/Keyboard 0x01, Consumer 0x0C)
  if (!info.hasVendorCollection) score -= 120;
  return score;
}

export class UniversalHidTransport {
  constructor() {
    this.mode = 'virtual'; // 'virtual' | 'webhid'
    this.device = null;
    this.descriptorInfo = null;
    this.virtualFlash = new Map();
    this.flashedSlotsMeta = new Map();
    this.txLog = [];
    this.onLog = null;
    this._pendingAckResolvers = [];
    this._boundInputHandler = (event) => this._handleInputReport(event);
  }

  static isWebHidSupported() {
    return typeof navigator !== 'undefined' && Boolean(navigator.hid);
  }

  _emitLog(direction, info) {
    const entry = {
      ts: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      direction,
      ...info,
    };
    this.txLog.unshift(entry);
    if (this.txLog.length > 200) this.txLog.pop();
    if (typeof this.onLog === 'function') this.onLog(entry);
  }

  _handleInputReport(event) {
    const data = new Uint8Array(event.data.buffer);
    const rx = {
      reportId: event.reportId,
      bytes: data,
      hex: bytesToHex(data),
    };
    this._emitLog('RX', {
      reportId: event.reportId,
      summary: `收到鼠标硬件回包 (Report 0x${event.reportId.toString(16).toUpperCase()}, ${data.length}B)`,
      hex: rx.hex,
    });
    const waiters = this._pendingAckResolvers.splice(0, this._pendingAckResolvers.length);
    for (const resolve of waiters) resolve(rx);
  }

  _waitForNextInputReport(timeoutMs = 220) {
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          const idx = this._pendingAckResolvers.indexOf(onRx);
          if (idx >= 0) this._pendingAckResolvers.splice(idx, 1);
          resolve(null);
        }
      }, timeoutMs);

      const onRx = (rx) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(rx);
        }
      };
      this._pendingAckResolvers.push(onRx);
    });
  }

  async connectWebHid({ showAllDevices = false } = {}) {
    if (!UniversalHidTransport.isWebHidSupported()) {
      throw new Error('当前浏览器不支持 WebHID，请使用桌面版 Chrome 或 Edge 打开本页面。');
    }

    const filters = showAllDevices ? [] : getAllWebHidFilters();
    const requested = await navigator.hid.requestDevice({ filters });
    if (!requested || requested.length === 0) {
      throw new Error('未选择任何鼠标设备。');
    }

    // Also check all already-authorized interfaces for the same VID/PID to automatically grab the vendor config channel
    let pool = [...requested];
    try {
      const granted = await navigator.hid.getDevices();
      const targetVid = requested[0].vendorId;
      const targetPid = requested[0].productId;
      for (const dev of granted) {
        if (dev.vendorId === targetVid && dev.productId === targetPid && !pool.includes(dev)) {
          pool.push(dev);
        }
      }
    } catch {
      /* ignore getDevices errors */
    }

    pool.sort((a, b) => scoreDeviceInterface(b) - scoreDeviceInterface(a));
    const chosen = pool[0];

    if (this.device && this.device !== chosen) {
      try {
        this.device.removeEventListener('inputreport', this._boundInputHandler);
      } catch {
        /* noop */
      }
    }

    if (!chosen.opened) {
      await chosen.open();
    }

    this.device = chosen;
    this.mode = 'webhid';
    this.descriptorInfo = inspectHidDeviceDescriptor(chosen);
    // Preserve non-empty productName from any sibling interface if the chosen vendor interface has an empty string
    const bestName =
      chosen.productName ||
      pool.find((d) => d.productName && d.productName.trim())?.productName ||
      `USB Mouse (0x${chosen.vendorId.toString(16).padStart(4, '0').toUpperCase()})`;
    this.descriptorInfo.productName = bestName;
    this.device.addEventListener('inputreport', this._boundInputHandler);

    const recommendedBrand = autoDetectBrandForHidDevice({
      vendorId: chosen.vendorId,
      productId: chosen.productId,
      productName: bestName,
      collections: chosen.collections,
    });
    const recommendedAdapter = autoSelectAdapterForHidDevice({
      vendorId: chosen.vendorId,
      productId: chosen.productId,
      productName: bestName,
      collections: chosen.collections,
    });
    const vidHex = `0x${chosen.vendorId.toString(16).padStart(4, '0').toUpperCase()}`;
    const pidHex = `0x${chosen.productId.toString(16).padStart(4, '0').toUpperCase()}`;
    const pagesText = this.descriptorInfo.usagePages
      .map((u) => `0x${u.usagePage.toString(16).toUpperCase()}`)
      .join(', ');

    this._emitLog('SYS', {
      summary: `已连接 ${bestName} (VID=${vidHex}, PID=${pidHex}, UsagePage=${pagesText}, VendorOut=${this.descriptorInfo.vendorOutputReports.length}, VendorFeat=${this.descriptorInfo.vendorFeatureReports.length})`,
      hex: '',
    });

    let interfaceWarning = '';
    if (chosen.vendorId === 0x1532 && !this.descriptorInfo.featureReports.some((r) => r.byteLength >= 90)) {
      interfaceWarning =
        '检测到雷蛇鼠标（VID 0x1532），但 Windows 下 Chrome/Edge 的 WebHID 安全机制屏蔽了雷蛇 90 字节主控制接口 (MI_00)，浏览器无法直接通过 WebHID 写入雷蛇板载宏（原生需雷云 Synapse，且雷蛇 XY 宏依赖雷云常驻）。';
    } else if (!this.descriptorInfo.hasWritableVendorChannel) {
      interfaceWarning = !this.descriptorInfo.hasWritableChannel
        ? '当前选中的接口为只读通道（无 Output/Feature 写入报告）。请点“显示全部 USB 设备”选择同名的另一个厂商配置接口，并确认已彻底退出官方驱动客户端。'
        : '当前接口不是厂商自定义通道（UsagePage < 0xFF00），Windows 浏览器通常会拦截标准鼠标/键盘接口的写入。请改选同名的厂商配置接口。';
    }

    return {
      device: chosen,
      displayName: bestName,
      descriptorInfo: this.descriptorInfo,
      recommendedBrand,
      recommendedAdapter,
      interfaceWarning,
    };
  }

  async disconnect() {
    if (this.device) {
      try {
        this.device.removeEventListener('inputreport', this._boundInputHandler);
        if (this.device.opened) await this.device.close();
      } catch {
        /* noop */
      }
    }
    this.device = null;
    this.descriptorInfo = null;
    this.mode = 'virtual';
    this._emitLog('SYS', { summary: '已断开实机连接，切换回虚拟板载沙箱模式', hex: '' });
  }

  /**
   * Resolves the exact WebHID transfer strategy strictly prioritizing writable vendor collections
   * (usagePage >= 0xFF00) so we never blindly attempt writing to protected OS mouse/keyboard collections.
   */
  _resolveHardwareTransferPlan(pkt) {
    const info = this.descriptorInfo;
    const rawPayload = pkt.bytes.subarray(1); // strip leading reportId
    const padByte = pkt.padByte ?? 0x00;

    const fitLength = (data, targetLen) => {
      if (!targetLen || targetLen <= 0 || data.length === targetLen) return data;
      const resized = new Uint8Array(targetLen);
      if (padByte !== 0) resized.fill(padByte);
      resized.set(data.subarray(0, Math.min(data.length, targetLen)), 0);
      return resized;
    };

    if (!info) {
      return {
        supported: true,
        method: pkt.reportType === 'feature' ? 'feature' : 'output',
        reportId: pkt.reportId,
        payload: rawPayload,
      };
    }

    // Razer Windows WebHID guard: Razer 90B feature reports require a >= 90B feature report channel
    if (info.vendorId === 0x1532 && rawPayload.length >= 90) {
      const razerFeat = info.featureReports.find((r) => r.byteLength >= 90);
      if (!razerFeat) {
        return {
          supported: false,
          reason:
            'Windows Chrome/Edge WebHID 安全沙箱屏蔽了雷蛇 90B 主控制通道 (MI_00)，当前打开的接口不包含 90 字节可写 Feature Report（可在「硬件诊断」查看该设备暴露的真实 Report 列表）。',
        };
      }
      return {
        supported: true,
        method: 'feature',
        reportId: razerFeat.reportId,
        payload: fitLength(rawPayload, razerFeat.byteLength),
      };
    }

    // Prioritize writable vendor collections (usagePage >= 0xFF00) exclusively first
    const vOuts = info.vendorOutputReports || [];
    const vFeats = info.vendorFeatureReports || [];

    const outExact = vOuts.find((r) => r.reportId === pkt.reportId);
    const featExact = vFeats.find((r) => r.reportId === pkt.reportId);

    if (pkt.reportType === 'output' && outExact) {
      return { supported: true, method: 'output', reportId: outExact.reportId, payload: fitLength(rawPayload, outExact.byteLength) };
    }
    if (pkt.reportType === 'feature' && featExact) {
      return { supported: true, method: 'feature', reportId: featExact.reportId, payload: fitLength(rawPayload, featExact.byteLength) };
    }
    if (outExact) {
      return { supported: true, method: 'output', reportId: outExact.reportId, payload: fitLength(rawPayload, outExact.byteLength) };
    }
    if (featExact) {
      return { supported: true, method: 'feature', reportId: featExact.reportId, payload: fitLength(rawPayload, featExact.byteLength) };
    }

    // Fallback to first writable vendor Output or Feature report declared by the mouse
    if (vOuts.length > 0) {
      const r = vOuts[0];
      return { supported: true, method: 'output', reportId: r.reportId, payload: fitLength(rawPayload, r.byteLength) };
    }
    if (vFeats.length > 0) {
      const r = vFeats[0];
      return { supported: true, method: 'feature', reportId: r.reportId, payload: fitLength(rawPayload, r.byteLength) };
    }

    // No writable vendor report exists at all on this HID handle
    return {
      supported: false,
      reason:
        '当前打开的 HID 接口没有可写的厂商配置通道（UsagePage >= 0xFF00 的 Output/Feature Report 均为 0），可能是系统受保护的基础指针/多媒体接口。请点“显示全部 USB 设备”改选另一个同名接口，或确认已退出官方驱动。',
    };
  }

  async _sendSinglePacketToDevice(pkt, { waitAck = true, ackTimeoutMs = 180 } = {}) {
    const plan = this._resolveHardwareTransferPlan(pkt);
    if (!plan.supported) {
      throw new Error(plan.reason);
    }

    const ackPromise = waitAck ? this._waitForNextInputReport(ackTimeoutMs) : Promise.resolve(null);

    const doSend = async (method) => {
      if (method === 'feature') {
        await this.device.sendFeatureReport(plan.reportId, plan.payload);
      } else {
        await this.device.sendReport(plan.reportId, plan.payload);
      }
    };

    let usedMethod = plan.method;
    try {
      await doSend(plan.method);
    } catch (firstErr) {
      // Only fall back to alternate method if descriptor actually declares that reportId on the alternate channel
      const altMethod = plan.method === 'output' ? 'feature' : 'output';
      const altList =
        altMethod === 'feature'
          ? this.descriptorInfo?.vendorFeatureReports || []
          : this.descriptorInfo?.vendorOutputReports || [];
      if (altList.some((r) => r.reportId === plan.reportId)) {
        try {
          await doSend(altMethod);
          usedMethod = altMethod;
        } catch {
          throw new Error(
            `HID 发送被系统拒绝 (${plan.method} Report 0x${plan.reportId.toString(16).toUpperCase()}, ${plan.payload.length}B): ${firstErr.message}`
          );
        }
      } else {
        throw new Error(
          `HID 发送被系统拒绝 (${plan.method} Report 0x${plan.reportId.toString(16).toUpperCase()}, ${plan.payload.length}B): ${firstErr.message}`
        );
      }
    }

    let ack = await ackPromise;
    // Feature-based protocols (MCHOSE Realtek, Rapoo A Hub) reply via receiveFeatureReport
    if (!ack && usedMethod === 'feature' && typeof this.device.receiveFeatureReport === 'function') {
      const readReportIds = [plan.reportId];
      if (pkt.responseReportId && !readReportIds.includes(pkt.responseReportId)) {
        readReportIds.push(pkt.responseReportId);
      }
      for (const rid of readReportIds) {
        try {
          const view = await this.device.receiveFeatureReport(rid);
          if (view && view.byteLength > 0) {
            const data = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
            ack = { reportId: rid, bytes: data, hex: bytesToHex(data) };
            this._emitLog('RX', {
              reportId: rid,
              summary: `收到 Feature 回包 (Report 0x${rid.toString(16).toUpperCase()}, ${data.length}B)`,
              hex: ack.hex,
            });
            break;
          }
        } catch {
          /* ignore if reportId doesn't support GET_FEATURE */
        }
      }
    }
    return { usedMethod, reportId: plan.reportId, payloadLen: plan.payload.length, ack };
  }

  /**
   * Non-destructive live handshake test (e.g., ATK 0x03/0x04/0x08 read) to confirm
   * two-way hardware communication before writing any flash bytes.
   */
  async probeDevice(adapter) {
    if (this.mode !== 'webhid' || !this.device || !this.device.opened) {
      return {
        ok: true,
        mode: 'virtual',
        ackCount: 1,
        message: '当前处于虚拟板载沙箱模式，通信正常。',
      };
    }

    const probePackets = [];
    if (typeof adapter.buildHandshakePackets === 'function') {
      probePackets.push(...adapter.buildHandshakePackets());
    } else {
      const q = adapter.buildStatusQueryPacket();
      if (q) probePackets.push(q);
    }
    if (typeof adapter.buildReadEepromPacket === 'function') {
      probePackets.push(adapter.buildReadEepromPacket(0x0000, 8));
    }

    let ackCount = 0;
    let lastError = '';
    let lastRxHex = '';
    for (const pkt of probePackets) {
      try {
        const res = await this._sendSinglePacketToDevice(pkt, { waitAck: true, ackTimeoutMs: 260 });
        this._emitLog('TX', {
          mode: 'webhid',
          reportId: res.reportId,
          cmd: pkt.cmd,
          summary: `${pkt.summary} [${res.usedMethod}, ${res.payloadLen}B]${res.ack ? ' ✓收到回包' : ' (无回包)'}`,
          hex: pkt.hex,
        });
        if (res.ack) {
          ackCount++;
          lastRxHex = res.ack.hex;
        }
        await sleep(25);
      } catch (err) {
        lastError = err.message;
        this._emitLog('ERR', { summary: err.message, hex: pkt.hex });
      }
    }

    return {
      ok: ackCount > 0 && !lastError,
      mode: 'webhid',
      sentCount: probePackets.length,
      ackCount,
      lastRxHex,
      lastError,
      message:
        ackCount > 0
          ? `握手成功！鼠标已回复 ${ackCount}/${probePackets.length} 帧硬件回包。`
          : lastError
          ? `通信失败：${lastError}`
          : '已发出检测包但未收到鼠标回包：请确认鼠标处于开机唤醒状态、已关闭官方驱动软件（如 ATK HUB），或改选另一个同名 USB 接口。',
    };
  }

  /**
   * Safely reads real EEPROM bytes from a connected CompX/ATK mouse via Cmd 0x08
   * without modifying any mouse memory.
   */
  async readRealEepromRange(adapter, startAddr, totalBytes = 48) {
    if (this.mode !== 'webhid' || !this.device || !this.device.opened) {
      throw new Error('请先通过 WebHID 连接真实鼠标再执行板载内存读取。');
    }
    if (typeof adapter.buildReadEepromPacket !== 'function') {
      throw new Error(`当前协议 (${adapter.shortName}) 暂不支持直接按地址读取 EEPROM。`);
    }

    const dumpLines = [];
    for (let offset = 0; offset < totalBytes; offset += 10) {
      const len = Math.min(10, totalBytes - offset);
      const addr = startAddr + offset;
      const pkt = adapter.buildReadEepromPacket(addr, len);
      const res = await this._sendSinglePacketToDevice(pkt, { waitAck: true, ackTimeoutMs: 260 });
      this._emitLog('TX', {
        mode: 'webhid',
        reportId: res.reportId,
        cmd: pkt.cmd,
        summary: `${pkt.summary}${res.ack ? ' ✓已读回' : ' (超时)'}`,
        hex: pkt.hex,
      });
      if (res.ack) {
        // CompX RX payload: [cmd=0x08, status, addrHi, addrLo, len, data0..data9, chk]
        const dataSlice = res.ack.bytes.subarray(5, 5 + len);
        dumpLines.push(
          `0x${addr.toString(16).padStart(4, '0').toUpperCase()} (${len}B): ${bytesToHex(dataSlice)}   | RAW: ${res.ack.hex}`
        );
      } else {
        dumpLines.push(`0x${addr.toString(16).padStart(4, '0').toUpperCase()} (${len}B): (未收到回包)`);
      }
      await sleep(25);
    }
    return dumpLines.join('\n');
  }

  async flashPackets(adapter, packets, meta = null) {
    if (!Array.isArray(packets) || packets.length === 0) {
      throw new Error('没有可发送的协议报文。');
    }

    // Always verify checksums & mirror into virtual Flash first
    const bytesWritten = adapter.applyPacketsToFlashImage(this.virtualFlash, packets);

    let ackCount = 0;
    let usedChannel = 'virtual';

    if (this.mode === 'webhid' && this.device && this.device.opened) {
      if (this.descriptorInfo && !this.descriptorInfo.hasWritableChannel) {
        throw new Error(
          '当前连接的接口为只读接口（无 Output/Feature 写入通道）。请重新连接并选择鼠标的另一个同名厂商接口，或先退出官方驱动软件。'
        );
      }

      // Send optional handshake before EEPROM write (critical for ATK/CompX 2.4G dongles)
      if (typeof adapter.buildHandshakePackets === 'function') {
        for (const hs of adapter.buildHandshakePackets()) {
          try {
            const hRes = await this._sendSinglePacketToDevice(hs, { waitAck: true, ackTimeoutMs: 200 });
            if (hRes.ack) ackCount++;
            this._emitLog('TX', {
              mode: 'webhid',
              reportId: hRes.reportId,
              cmd: hs.cmd,
              summary: `${hs.summary} [${hRes.usedMethod}]${hRes.ack ? ' ✓ACK' : ''}`,
              hex: hs.hex,
            });
            await sleep(20);
          } catch {
            /* continue to data frames to report exact write error if any */
          }
        }
      }

      for (const pkt of packets) {
        const res = await this._sendSinglePacketToDevice(pkt, { waitAck: true, ackTimeoutMs: 180 });
        usedChannel = `${res.usedMethod} 0x${res.reportId.toString(16).toUpperCase()} (${res.payloadLen}B)`;
        if (res.ack) ackCount++;

        this._emitLog('TX', {
          mode: 'webhid',
          reportId: res.reportId,
          cmd: pkt.cmd,
          summary: `${pkt.summary} [${res.usedMethod}${res.ack ? ' · ✓硬件确认' : ' · 无ACK'}]`,
          hex: pkt.hex,
        });
        await sleep(22);
      }
    } else {
      for (const pkt of packets) {
        this._emitLog('TX', {
          mode: 'virtual',
          reportId: pkt.reportId,
          cmd: pkt.cmd,
          summary: pkt.summary,
          hex: pkt.hex,
        });
      }
    }

    if (meta && Number.isInteger(meta.slot)) {
      this.flashedSlotsMeta.set(meta.slot, {
        ...meta,
        adapterId: adapter.id,
        flashedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      });
    }

    return {
      mode: this.mode,
      packetsSent: packets.length,
      bytesWritten,
      ackCount,
      usedChannel,
      hardwareConfirmed: this.mode === 'virtual' ? true : ackCount > 0,
    };
  }

  getDiagnosticReportText(brand, adapter) {
    const d = this.descriptorInfo;
    const lines = [
      `=== OmniMouse WebHID 诊断报告 ===`,
      `模式: ${this.mode}`,
      `选择品牌: ${brand?.brandZh || '-'} (${brand?.id || '-'})`,
      `选择协议: ${adapter?.name || '-'} (${adapter?.id || '-'})`,
    ];
    if (d) {
      lines.push(
        `设备名称: ${d.productName}`,
        `VID / PID: 0x${d.vendorId.toString(16).padStart(4, '0').toUpperCase()} / 0x${d.productId
          .toString(16)
          .padStart(4, '0')
          .toUpperCase()}`,
        `UsagePages: ${d.usagePages
          .map((u) => `0x${u.usagePage.toString(16).toUpperCase()}:0x${u.usage.toString(16).toUpperCase()}`)
          .join(', ')}`,
        `OutputReports: ${
          d.outputReports.map((r) => `ID=0x${r.reportId.toString(16).toUpperCase()}(${r.byteLength}B)`).join(', ') ||
          '无'
        }`,
        `FeatureReports: ${
          d.featureReports.map((r) => `ID=0x${r.reportId.toString(16).toUpperCase()}(${r.byteLength}B)`).join(', ') ||
          '无'
        }`,
        `InputReports: ${
          d.inputReports.map((r) => `ID=0x${r.reportId.toString(16).toUpperCase()}(${r.byteLength}B)`).join(', ') ||
          '无'
        }`
      );
    } else {
      lines.push('当前未连接实机 WebHID 设备。');
    }
    lines.push('--- 最近 8 条收发日志 ---');
    for (const entry of this.txLog.slice(0, 8)) {
      lines.push(`[${entry.ts}] ${entry.direction}: ${entry.summary}${entry.hex ? ` | ${entry.hex}` : ''}`);
    }
    return lines.join('\n');
  }

  getFlashHexDump(startAddr, length = 256) {
    const lines = [];
    for (let offset = 0; offset < length; offset += 16) {
      const addr = startAddr + offset;
      const rowBytes = [];
      let hasAny = false;
      for (let i = 0; i < 16; i++) {
        if (this.virtualFlash.has(addr + i)) {
          rowBytes.push(this.virtualFlash.get(addr + i).toString(16).padStart(2, '0').toUpperCase());
          hasAny = true;
        } else {
          rowBytes.push('--');
        }
      }
      if (hasAny) {
        lines.push(`0x${addr.toString(16).padStart(4, '0').toUpperCase()}  ${rowBytes.join(' ')}`);
      }
    }
    return lines.length > 0 ? lines.join('\n') : '(当前槽位板载 Flash 尚未烧录数据)';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
