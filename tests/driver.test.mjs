import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  expandMacroToHardwarePrimitives,
  exportMacroToJson,
  exportMacroToRapooAHubJson,
  importMacroFromText,
} from '../src/core/macro-schema.js';
import { OnboardMouseVM } from '../src/core/onboard-vm.js';
import { BRAND_REGISTRY, getBrandById } from '../src/core/vendor-registry.js';
import {
  autoDetectBrandForHidDevice,
  autoSelectAdapterForHidDevice,
  listProtocolAdapters,
  getProtocolAdapter,
} from '../src/protocols/index.js';
import { createServer } from '../src/server.js';
import {
  inspectHidDeviceDescriptor,
  UniversalHidTransport,
} from '../src/transport/webhid-transport.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRESETS_DIR = path.resolve(__dirname, '..', 'presets');

test('Vendor registry covers all 20 requested domestic and international mouse brands', () => {
  const required = [
    'atk', 'mchose', 'scyrox', 'oyrein', 'vgn', 'rapoo',
    'eweadn', 'dareu', 'jamesdonkey', 'darmoshark', 'aula', 'keychron',
    'logitech', 'razer', 'bloody', 'steelseries', 'corsair', 'asus_rog', 'lamzu', 'ajazz',
  ];
  const ids = new Set(BRAND_REGISTRY.map((b) => b.id));
  for (const id of required) {
    assert.ok(ids.has(id), `Missing brand "${id}" in BRAND_REGISTRY`);
  }
  assert.equal(BRAND_REGISTRY.length, 20);
});

test('Multi-format importer handles UMM-JSON, bare action array, legacy events, and CSV trajectory', () => {
  // 1. UMM-JSON preset
  const presetRaw = fs.readFileSync(path.join(PRESETS_DIR, 'rapoo_lr_strafe_combo.json'), 'utf8');
  const umm = importMacroFromText(presetRaw);
  assert.equal(umm.format, 'umm-json');
  assert.equal(umm.macros[0].loopMode, 'hold_loop');
  assert.ok(umm.macros[0].actions.some((a) => a.type === 'mouse_move' && a.dx < 0));
  assert.ok(umm.macros[0].actions.some((a) => a.type === 'mouse_move' && a.dx > 0));

  // 2. Bare action array
  const arr = importMacroFromText(
    JSON.stringify([
      { type: 'mouse_move', dx: -40, dy: 0 },
      { type: 'mouse_click', button: 'left', durationMs: 20 },
      { type: 'mouse_move', dx: 40, dy: 0 },
    ]),
    'arr_test'
  );
  assert.equal(arr.format, 'action-array');
  assert.equal(arr.macros[0].actions.length, 3);

  // 3. CSV trajectory
  const csv = importMacroFromText('# dx,dy,delay\n-25,5,10\n25,5,10\n', 'csv_test');
  assert.equal(csv.format, 'csv-trajectory');
  assert.equal(csv.macros[0].actions.filter((a) => a.type === 'mouse_move').length, 2);

  // 4. Round-trip JSON export
  const reExported = exportMacroToJson(umm.macros[0]);
  const reParsed = importMacroFromText(reExported);
  assert.equal(reParsed.macros[0].name, umm.macros[0].name);
});

test('Auto-chunking splits large left/right mouse movement (>127px) into int8-safe HID frames', () => {
  const expanded = expandMacroToHardwarePrimitives({
    name: 'Large Move',
    loopMode: 'once',
    autoReleaseKeys: true,
    actions: [
      { type: 'mouse_move', dx: 420, dy: -260, steps: 1, intervalMs: 0 },
      { type: 'key_down', key: 'LShift' }, // dangling press to verify auto-release
    ],
  });

  const moves = expanded.primitives.filter((p) => p.type === 'mouse_move');
  assert.ok(moves.length >= 4, 'Expected at least 4 int8 chunks for dx=420');
  for (const m of moves) {
    assert.ok(m.dx >= -127 && m.dx <= 127, `dx out of int8 range: ${m.dx}`);
    assert.ok(m.dy >= -127 && m.dy <= 127, `dy out of int8 range: ${m.dy}`);
  }
  const sumDx = moves.reduce((s, m) => s + m.dx, 0);
  const sumDy = moves.reduce((s, m) => s + m.dy, 0);
  assert.equal(sumDx, 420);
  assert.equal(sumDy, -260);

  // Verify dangling LShift was auto-released
  const lastOp = expanded.primitives[expanded.primitives.length - 1];
  assert.deepEqual(lastOp, { type: 'key_up', key: 'LShift' });
});

test('All 5 protocol adapters compile, verify checksums, write Flash, and round-trip decode via OnboardMouseVM', () => {
  const presetRaw = fs.readFileSync(path.join(PRESETS_DIR, 'quick_turn_180_right.json'), 'utf8');
  const macro = importMacroFromText(presetRaw).macros[0];

  for (const adapter of listProtocolAdapters()) {
    const compiled = adapter.compileMacro(macro, { seed: 7 });
    assert.ok(compiled.packets.length >= 2, `${adapter.id} should emit data + bind packets`);

    // CompX specific strict 17-byte 0x55 checksum invariant
    if (adapter.id === 'compx') {
      for (const pkt of compiled.packets) {
        assert.equal(pkt.bytes.length, 17);
        assert.equal(pkt.bytes[0], 0x08);
        const sum = pkt.bytes.reduce((a, b) => (a + b) & 0xff, 0);
        assert.equal(sum, 0x55, 'CompX 17-byte packet sum must equal 0x55 mod 256');
      }
    }

    // Flash into simulated onboard EEPROM & decode ONLY from EEPROM bytes
    const flashMap = new Map();
    const written = adapter.applyPacketsToFlashImage(flashMap, compiled.packets);
    const expectedWritten =
      adapter.id === 'compx' ? compiled.bytecode.length + 4 : compiled.bytecode.length;
    assert.equal(written, expectedWritten, `${adapter.id} flash written byte count mismatch`);

    const vm = new OnboardMouseVM(adapter, flashMap);
    const sim = vm.simulateTrigger(macro.slot, { holdDurationMs: 200 });
    assert.equal(sim.cyclesCompleted, 1);
    if (adapter.id === 'compx') {
      // Native ATK/CompX 0x0320 5-byte events only support Keyboard + Mouse Button + Delay (no XY move opcode)
      assert.ok(compiled.droppedMoveCount > 0);
      assert.ok(sim.log.some((e) => e.type === 'mouse_down' && e.button === 'right'));
      assert.ok(sim.log.some((e) => e.type === 'mouse_down' && e.button === 'left'));
    } else {
      assert.equal(sim.cursor.x, 420, `${adapter.id} onboard VM must reproduce exact dx=+420`);
      assert.equal(sim.cursor.y, -6, `${adapter.id} onboard VM must reproduce exact dy=-6`);
    }
  }
});

test('Rapoo Onboard VM faithfully executes all 5 loop modes', () => {
  const rapoo = getProtocolAdapter('rapoo');
  const baseActions = [
    { type: 'mouse_down', button: 'left' },
    { type: 'mouse_move', dx: 10, dy: 5, steps: 1, intervalMs: 0 },
    { type: 'delay', ms: 50 },
    { type: 'mouse_up', button: 'left' },
    { type: 'delay', ms: 50 },
  ];

  const runMode = (loopMode, repeatCount, holdDurationMs) => {
    const compiled = rapoo.compileMacro({
      name: `mode_${loopMode}`,
      slot: 0,
      triggerButton: 'back',
      loopMode,
      repeatCount,
      actions: baseActions,
    });
    const flash = new Map();
    rapoo.applyPacketsToFlashImage(flash, compiled.packets);
    return new OnboardMouseVM(rapoo, flash).simulateTrigger(0, { holdDurationMs });
  };

  // 1. once
  const rOnce = runMode('once', 1, 500);
  assert.equal(rOnce.cyclesCompleted, 1);
  assert.equal(rOnce.cursor.x, 10);

  // 2. repeat_n (3 times)
  const rRep = runMode('repeat_n', 3, 500);
  assert.equal(rRep.cyclesCompleted, 3);
  assert.equal(rRep.cursor.x, 30);

  // 3. hold_loop (hold 125ms -> stops mid-2nd cycle immediately & auto-releases left button)
  const rHold = runMode('hold_loop', 1, 125);
  assert.equal(rHold.stoppedReason, 'button_released_immediately');
  assert.equal(rHold.cyclesCompleted, 1);
  assert.ok(rHold.log.some((e) => e.type === 'mouse_up' && e.note === 'auto-release on stop'));

  // 4. hold_finish_loop (hold 125ms -> finishes 2nd full cycle before stopping)
  const rHoldFin = runMode('hold_finish_loop', 1, 125);
  assert.equal(rHoldFin.stoppedReason, 'button_released_after_cycle');
  assert.equal(rHoldFin.cyclesCompleted, 2);
  assert.equal(rHoldFin.cursor.x, 20);

  // 5. toggle (second press at 260ms stops)
  const rToggle = runMode('toggle', 1, 260);
  assert.equal(rToggle.stoppedReason, 'toggle_second_press_stop');
  assert.ok(rToggle.cyclesCompleted >= 2);
});

test('Preflight warns when targeting XY-move macro on standard key-only CompX/VIA brand profile', () => {
  const presetRaw = fs.readFileSync(path.join(PRESETS_DIR, 'rapoo_lr_strafe_combo.json'), 'utf8');
  const macro = importMacroFromText(presetRaw).macros[0];

  const vgn = getBrandById('vgn');
  const compx = getProtocolAdapter('compx');
  const pf = compx.preflight(macro, vgn);
  assert.equal(pf.ok, true);
  assert.ok(pf.warnings.length >= 1, 'Expected capability warning for standard VGN XY move');
  assert.ok(pf.compiled.droppedMoveCount > 0, 'Native CompX 5-byte encoder drops unsupported XY move opcodes cleanly');

  // Verify native ATK 0x0060 button binding & 0x031F/0x0320 5-byte event layout matches live 0x373B/0x11FE dump
  const bindPkt = pf.compiled.packets[pf.compiled.packets.length - 1];
  // Back button = 0x006C, Macro #0, Hold Loop = 0xFE, Checksum = 0x51 -> [06 00 FE 51]
  assert.deepEqual(Array.from(bindPkt.bytes.subarray(6, 10)), [0x06, 0x00, 0xfe, 0x51]);
  assert.equal(pf.compiled.bytecode[31], pf.compiled.eventCount);
  // First event is key_down 'A' (0x81, 0x04, 0x00, ...)
  assert.equal(pf.compiled.bytecode[32], 0x81);
  assert.equal(pf.compiled.bytecode[33], 0x04);
});

test('HTTP server serves WebHID driver UI and /api/presets endpoint', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('OmniMouse'));

    const presetRes = await fetch(`http://127.0.0.1:${port}/api/presets`);
    assert.equal(presetRes.status, 200);
    const data = await presetRes.json();
    assert.equal(data.presets.length, 5);

    const staticPresetsRes = await fetch(`http://127.0.0.1:${port}/presets/index.json`);
    assert.equal(staticPresetsRes.status, 200);
    const staticData = await staticPresetsRes.json();
    assert.equal(staticData.presets.length, 5);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('ATK/CompX WebHID transport uses Output Report 0x08 via descriptor introspection and receives ACK', async () => {
  const compx = getProtocolAdapter('compx');
  assert.equal(compx.reportType, 'output');
  assert.equal(compx.buildHandshakePackets().length, 2);

  // Mock an ATK X1 / CompX WebHID device declaring Report ID 0x08 as 16-byte Output Report
  const sentCalls = [];
  let inputListener = null;
  const mockAtkDevice = {
    vendorId: 0x373b,
    productId: 0x1018,
    productName: 'ATK X1 Ultimate 8K',
    opened: true,
    collections: [
      {
        usagePage: 0xff02,
        usage: 0x0002,
        outputReports: [{ reportId: 0x08, items: [{ reportSize: 8, reportCount: 16 }] }],
        featureReports: [],
        inputReports: [{ reportId: 0x08, items: [{ reportSize: 8, reportCount: 16 }] }],
      },
    ],
    addEventListener(type, fn) {
      if (type === 'inputreport') inputListener = fn;
    },
    removeEventListener() {},
    async sendReport(reportId, payload) {
      sentCalls.push({ method: 'output', reportId, length: payload.length });
      // Echo hardware ACK back via inputreport
      if (inputListener) {
        queueMicrotask(() => {
          inputListener({ reportId: 0x08, data: new DataView(new Uint8Array(16).buffer) });
        });
      }
    },
    async sendFeatureReport() {
      throw new Error('Should NOT call sendFeatureReport on Output-only ATK 0x08 descriptor');
    },
  };

  const info = inspectHidDeviceDescriptor(mockAtkDevice);
  assert.equal(info.hasVendorCollection, true);
  assert.equal(info.hasWritableChannel, true);
  assert.equal(info.outputReports[0].reportId, 0x08);
  assert.equal(info.outputReports[0].byteLength, 16);

  const transport = new UniversalHidTransport();
  transport.mode = 'webhid';
  transport.device = mockAtkDevice;
  transport.descriptorInfo = info;
  mockAtkDevice.addEventListener('inputreport', transport._boundInputHandler);

  const compiled = compx.compileMacro({
    name: 'ATK Test',
    slot: 0,
    triggerButton: 'back',
    loopMode: 'once',
    actions: [{ type: 'mouse_click', button: 'left', durationMs: 20 }],
  });
  const res = await transport.flashPackets(compx, compiled.packets, { slot: 0, name: 'ATK Test' });
  assert.equal(res.mode, 'webhid');
  assert.equal(res.hardwareConfirmed, true);
  assert.ok(res.ackCount >= compiled.packets.length);
  assert.ok(sentCalls.every((c) => c.method === 'output' && c.reportId === 0x08 && c.length === 16));
});

test('Every DOM element ID referenced in src/web/app.js exists in root index.html', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'web', 'app.js'), 'utf8');
  const matches = [...js.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)];
  assert.ok(matches.length > 30);
  for (const [, id] of matches) {
    assert.ok(
      html.includes(`id="${id}"`),
      `Missing element id="${id}" in index.html`
    );
  }
});

test('Rapoo official AHub JSON (Platform: AHub, InfoList) parses, compresses periodic jitter, and round-trips', () => {
  const sampleRapooAHub = {
    Platform: 'AHub',
    Macro: {
      CycleNumber: 0,
      ID: 0,
      IgnoreDelay: false,
      Name: 'JitterHold_3px',
      PlayType: 3,
      InfoList: [
        { Action: 1, Delay: 0, KeyCode: 240, Type: 1, X: 0, Y: 0 },
        ...Array.from({ length: 150 }).flatMap(() => [
          { Action: 0, Delay: 5, KeyCode: 0, Type: 2, X: 0, Y: 0 },
          { Action: 0, Delay: 0, KeyCode: 0, Type: 3, X: 3, Y: 3 },
          { Action: 0, Delay: 5, KeyCode: 0, Type: 2, X: 0, Y: 0 },
          { Action: 0, Delay: 0, KeyCode: 0, Type: 3, X: -3, Y: -3 },
        ]),
      ],
    },
  };

  const imported = importMacroFromText(JSON.stringify(sampleRapooAHub));
  assert.equal(imported.format, 'rapoo-ahub-json');
  assert.equal(imported.compressedFrom, 601);
  const macro = imported.macros[0];
  assert.equal(macro.name, 'JitterHold_3px');
  assert.equal(macro.triggerButton, 'left');
  assert.equal(macro.loopMode, 'hold_loop');
  assert.equal(macro.actions.length, 5);
  assert.deepEqual(macro.actions[0], { type: 'mouse_down', button: 'left' });
  assert.deepEqual(macro.actions[2], { type: 'mouse_move', dx: 3, dy: 3, steps: 1, intervalMs: 0 });
  assert.deepEqual(macro.actions[4], { type: 'mouse_move', dx: -3, dy: -3, steps: 1, intervalMs: 0 });

  // Export back to Rapoo AHub format
  const exported = JSON.parse(exportMacroToRapooAHubJson(macro));
  assert.equal(exported.Platform, 'AHub');
  assert.equal(exported.Macro.PlayType, 3);
  assert.ok(exported.Macro.InfoList.some((x) => x.Type === 3 && x.X === 3 && x.Y === 3));
});

test('CompX 0x0060 button binding & restore-default entries obey 4-byte 0x55 checksum rule', () => {
  const compx = getProtocolAdapter('compx');
  const compiled = compx.compileMacro({
    name: 'BtnChk',
    slot: 0,
    triggerButton: 'back',
    loopMode: 'hold_loop',
    actions: [{ type: 'mouse_click', button: 'left', durationMs: 20 }],
  });
  const bindPkt = compiled.packets[compiled.packets.length - 1];
  const entry4 = bindPkt.bytes.subarray(6, 10);
  const entrySum = entry4.reduce((a, b) => (a + b) & 0xff, 0);
  assert.equal(entrySum, 0x55, 'CompX 4-byte button table entry must sum to 0x55 mod 256');

  const restorePkts = compx.buildRestoreDefaultButtonsPackets();
  assert.equal(restorePkts.length, 5);
  for (const p of restorePkts) {
    assert.equal(p.bytes.reduce((a, b) => (a + b) & 0xff, 0), 0x55);
    assert.equal(p.bytes.subarray(6, 10).reduce((a, b) => (a + b) & 0xff, 0), 0x55);
  }
});

test('MCHOSE, Logitech, and Razer auto-detect correct brands, protocols, and handshake packets', () => {
  const mockMchose = {
    vendorId: 0x3837,
    productId: 0x100b,
    productName: 'MCHOSE A5 V3',
    collections: [
      { usagePage: 0xff0b, usage: 0x104 },
      { usagePage: 0xff01, usage: 0x01 },
    ],
  };
  assert.equal(autoDetectBrandForHidDevice(mockMchose)?.id, 'mchose');
  assert.equal(autoSelectAdapterForHidDevice(mockMchose).id, 'mchose_realtek');

  const mockLogi = {
    vendorId: 0x046d,
    productId: 0xc547,
    productName: 'PRO X SUPERLIGHT 2',
    collections: [{ usagePage: 0xff00, usage: 0x01 }],
  };
  assert.equal(autoDetectBrandForHidDevice(mockLogi)?.id, 'logitech');
  const logiAdapter = autoSelectAdapterForHidDevice(mockLogi);
  assert.equal(logiAdapter.id, 'logitech_hidpp');
  assert.equal(logiAdapter.buildHandshakePackets().length, 2);

  const mockRazer = {
    vendorId: 0x1532,
    productId: 0x00c0,
    productName: 'Razer Viper V3 Pro',
    collections: [{ usagePage: 0xff00, usage: 0x02 }],
  };
  assert.equal(autoDetectBrandForHidDevice(mockRazer)?.id, 'razer');
  const razerAdapter = autoSelectAdapterForHidDevice(mockRazer);
  assert.equal(razerAdapter.id, 'razer_hid');
  const rzHs = razerAdapter.buildHandshakePackets();
  assert.equal(rzHs.length, 2);
  assert.equal(rzHs[0].bytes.length, 91);
});

test('All 20 brands declare vendor-only WebHID usagePages (>= 0xFF00) and Razer/MCHOSE guards work cleanly', () => {
  // 1. Regression guard: no brand may put protected OS mouse/keyboard usagePages (< 0xFF00) in filters
  for (const b of BRAND_REGISTRY) {
    assert.ok(b.usagePages.length > 0, `${b.id} must declare at least one vendor usagePage`);
    for (const up of b.usagePages) {
      assert.ok(
        up >= 0xff00,
        `Brand "${b.id}" contains protected usagePage 0x${up.toString(16)} which causes Windows WebHID write errors`
      );
    }
  }

  // 2. Razer Viper V3 Pro on Windows without 90B feature report returns clean diagnostic instead of blind write
  const razer = getProtocolAdapter('razer_hid');
  const transport = new UniversalHidTransport();
  transport.descriptorInfo = inspectHidDeviceDescriptor({
    vendorId: 0x1532,
    productId: 0x00c0,
    productName: 'Razer Viper V3 Pro',
    collections: [{ usagePage: 0x0001, usage: 0x0002, outputReports: [], featureReports: [], inputReports: [] }],
  });
  const plan = transport._resolveHardwareTransferPlan(razer.buildHandshakePackets()[0]);
  assert.equal(plan.supported, false);
  assert.ok(plan.reason.includes('WebHID'));

  // 3. MCHOSE A5 V3 64-byte Report 0x11 resizing pads with 0xFF (bitwise inverted zeros)
  const mchose = getProtocolAdapter('mchose_realtek');
  transport.descriptorInfo = inspectHidDeviceDescriptor({
    vendorId: 0x3837,
    productId: 0x100b,
    productName: 'MCHOSE A5 V3',
    collections: [
      {
        usagePage: 0xff01,
        usage: 0x0001,
        outputReports: [],
        featureReports: [{ reportId: 0x11, items: [{ reportSize: 8, reportCount: 64 }] }],
        inputReports: [],
      },
    ],
  });
  const mPlan = transport._resolveHardwareTransferPlan(mchose.buildStatusQueryPacket());
  assert.equal(mPlan.supported, true);
  assert.equal(mPlan.method, 'feature');
  assert.equal(mPlan.reportId, 0x11);
  assert.equal(mPlan.payload.length, 64);
  assert.equal(mPlan.payload[63], 0xff, 'Inverted MCHOSE frame must pad trailing bytes with 0xFF');
});
