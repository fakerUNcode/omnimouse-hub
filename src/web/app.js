/**
 * OmniMouse Hub — Beginner-Friendly 3-Step Wizard & WebHID Diagnostic Controller
 * Styled per local tech-orator Gemini DESIGN.md (zero hardcoded theme hex in Canvas).
 */

import { HID_KEYCODES, TRIGGER_BUTTONS } from '../core/hid-keycodes.js';
import {
  createEmptyMacro,
  DELAY_MODES,
  exportMacroToJson,
  exportMacroToRapooAHubJson,
  importMacroFromText,
  LOOP_MODES,
  validateMacro,
} from '../core/macro-schema.js';
import { OnboardMouseVM } from '../core/onboard-vm.js';
import { BRAND_REGISTRY, getBrandById } from '../core/vendor-registry.js';
import { getProtocolAdapter, listProtocolAdapters } from '../protocols/index.js';
import { UniversalHidTransport } from '../transport/webhid-transport.js';

const transport = new UniversalHidTransport();

const PLAIN_TRIGGER_LABELS = {
  back: '侧键后退',
  forward: '侧键前进',
  middle: '滚轮中键',
  dpi_plus: 'DPI+ 键',
  dpi_minus: 'DPI- 键',
  sniper: '火力/狙击键',
  left: '鼠标左键',
  right: '鼠标右键',
};

const PLAIN_LOOP_LABELS = {
  once: '按一次跑一遍',
  repeat_n: '重复 N 次',
  hold_loop: '按住循环·松手立刻停',
  hold_finish_loop: '按住循环·跑完本轮停',
  toggle: '按一下开·再按一下关',
};

const WIZARD_TRIGGERS = ['back', 'forward', 'middle', 'dpi_plus', 'sniper', 'left'];

const state = {
  brandId: 'rapoo',
  protocolId: 'rapoo',
  presets: [],
  activePresetIdx: 0,
  xyVerdict: '未实测',
  macro: createEmptyMacro({
    name: '雷柏 XY 位移兼容实测（±12px 左右抖动）',
    description: '公网兼容测试专用：默认绑定后退侧键（安全不改左键），按住侧键测试鼠标板载芯片能否自主左右移动光标。',
    slot: 0,
    triggerButton: 'back',
    loopMode: 'hold_loop',
    repeatCount: 1,
    delayMode: 'recorded',
    actions: [
      { type: 'mouse_move', dx: 12, dy: 0, steps: 1, intervalMs: 0 },
      { type: 'delay', ms: 25 },
      { type: 'mouse_move', dx: -12, dy: 0, steps: 1, intervalMs: 0 },
      { type: 'delay', ms: 25 },
    ],
  }),
  recording: false,
  recordLastTs: 0,
  recordAccumDx: 0,
  recordAccumDy: 0,
  lastCompiled: null,
};

const el = {
  brandSelect: document.getElementById('brand-select'),
  protocolSelect: document.getElementById('protocol-select'),
  connectionBadge: document.getElementById('connection-badge'),
  connectionText: document.getElementById('connection-text'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  btnConnectHid: document.getElementById('btn-connect-hid'),
  btnConnectAll: document.getElementById('btn-connect-all'),
  btnProbeDevice: document.getElementById('btn-probe-device'),
  btnDisconnectHid: document.getElementById('btn-disconnect-hid'),
  step1StatusBox: document.getElementById('step1-status-box'),
  step1StatusText: document.getElementById('step1-status-text'),
  presetChips: document.getElementById('preset-chips'),
  dropZone: document.getElementById('drop-zone'),
  jsonFileInput: document.getElementById('json-file-input'),
  btnImportFile: document.getElementById('btn-import-file'),
  btnExportJson: document.getElementById('btn-export-json'),
  btnExportRapoo: document.getElementById('btn-export-rapoo'),
  btnNewMacro: document.getElementById('btn-new-macro'),
  triggerPillGrid: document.getElementById('trigger-pill-grid'),
  loopPillGrid: document.getElementById('loop-pill-grid'),
  wizardRepeatWrap: document.getElementById('wizard-repeat-wrap'),
  wizardRepeatCount: document.getElementById('wizard-repeat-count'),
  wizardMacroTitle: document.getElementById('wizard-macro-title'),
  wizardMacroMeta: document.getElementById('wizard-macro-meta'),
  wizAddLeft: document.getElementById('wiz-add-left'),
  wizAddRight: document.getElementById('wiz-add-right'),
  wizAddDown: document.getElementById('wiz-add-down'),
  wizAddClick: document.getElementById('wiz-add-click'),
  wizAddDelay: document.getElementById('wiz-add-delay'),
  wizToggleRecord: document.getElementById('wiz-toggle-record'),
  recordPad: document.getElementById('record-pad'),
  wizardStepsList: document.getElementById('wizard-steps-list'),
  trajectoryCanvas: document.getElementById('trajectory-canvas'),
  trajectoryMetrics: document.getElementById('trajectory-metrics'),
  btnRunOnboardVm: document.getElementById('btn-run-onboard-vm'),
  byteBudgetLabel: document.getElementById('byte-budget-label'),
  byteBudgetFill: document.getElementById('byte-budget-fill'),
  protocolSummaryHint: document.getElementById('protocol-summary-hint'),
  macroSlot: document.getElementById('macro-slot'),
  btnOpenFlash: document.getElementById('btn-open-flash'),
  flashResultBanner: document.getElementById('flash-result-banner'),
  flashResultText: document.getElementById('flash-result-text'),
  btnVerdictPass: document.getElementById('btn-verdict-pass'),
  btnVerdictFail: document.getElementById('btn-verdict-fail'),
  btnCopyDiag: document.getElementById('btn-copy-diag'),
  btnCopyDiag2: document.getElementById('btn-copy-diag-2'),
  btnGotoDiag: document.getElementById('btn-goto-diag'),
  vmHoldMs: document.getElementById('vm-hold-ms'),
  vmHoldVal: document.getElementById('vm-hold-val'),
  vmLogOutput: document.getElementById('vm-log-output'),
  // Advanced view
  macroName: document.getElementById('macro-name'),
  macroDelayMode: document.getElementById('macro-delay-mode'),
  macroFixedDelay: document.getElementById('macro-fixed-delay'),
  fixedDelayField: document.getElementById('fixed-delay-field'),
  macroAutoRelease: document.getElementById('macro-auto-release'),
  insDx: document.getElementById('ins-dx'),
  insDy: document.getElementById('ins-dy'),
  insMoveSteps: document.getElementById('ins-move-steps'),
  insMoveInterval: document.getElementById('ins-move-interval'),
  btnInsertMove: document.getElementById('btn-insert-move'),
  insMouseType: document.getElementById('ins-mouse-type'),
  insMouseBtn: document.getElementById('ins-mouse-btn'),
  insMouseVal: document.getElementById('ins-mouse-val'),
  btnInsertMouse: document.getElementById('btn-insert-mouse'),
  insKeyType: document.getElementById('ins-key-type'),
  insKeyName: document.getElementById('ins-key-name'),
  btnInsertKey: document.getElementById('btn-insert-key'),
  insDelayMs: document.getElementById('ins-delay-ms'),
  btnInsertDelay: document.getElementById('btn-insert-delay'),
  btnScaleFaster: document.getElementById('btn-scale-faster'),
  btnScaleSlower: document.getElementById('btn-scale-slower'),
  btnInsertLrSweep: document.getElementById('btn-insert-lr-sweep'),
  actionCount: document.getElementById('action-count'),
  primitiveCount: document.getElementById('primitive-count'),
  actionTbody: document.getElementById('action-tbody'),
  jsonEditor: document.getElementById('json-editor'),
  btnApplyJson: document.getElementById('btn-apply-json'),
  jsonErrorMsg: document.getElementById('json-error-msg'),
  // Mouse & Performance
  onboardSlotsList: document.getElementById('onboard-slots-list'),
  perfDpi: document.getElementById('perf-dpi'),
  perfDpiVal: document.getElementById('perf-dpi-val'),
  perfDpiY: document.getElementById('perf-dpi-y'),
  perfDpiYVal: document.getElementById('perf-dpi-y-val'),
  perfPolling: document.getElementById('perf-polling'),
  perfLod: document.getElementById('perf-lod'),
  perfDebounce: document.getElementById('perf-debounce'),
  perfDebounceVal: document.getElementById('perf-debounce-val'),
  perfMotionSync: document.getElementById('perf-motion-sync'),
  perfRipple: document.getElementById('perf-ripple'),
  btnFlashPerf: document.getElementById('btn-flash-perf'),
  // Diagnostics
  descriptorBox: document.getElementById('descriptor-box'),
  txLogList: document.getElementById('tx-log-list'),
  packetCountLabel: document.getElementById('packet-count-label'),
  packetList: document.getElementById('packet-list'),
  eepromHexdump: document.getElementById('eeprom-hexdump'),
  btnQueryStatus: document.getElementById('btn-query-status'),
  btnReadRealEeprom: document.getElementById('btn-read-real-eeprom'),
  btnRestoreButtons: document.getElementById('btn-restore-buttons'),
  vendorSearch: document.getElementById('vendor-search'),
  vendorTbody: document.getElementById('vendor-tbody'),
  // Dialog & Toast
  flashDialog: document.getElementById('flash-dialog'),
  flashPreflightBody: document.getElementById('flash-preflight-body'),
  flashStripXy: document.getElementById('flash-strip-xy'),
  btnConfirmFlash: document.getElementById('btn-confirm-flash'),
  toastRegion: document.getElementById('toast-region'),
  srLiveRegion: document.getElementById('sr-live-region'),
};

const getCurrentBrand = () => getBrandById(state.brandId);
const getCurrentAdapter = () => getProtocolAdapter(state.protocolId);

function switchTab(tabId) {
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('is-active', p.id === `tab-${tabId}`));
}

function showToast(message) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else if (el.srLiveRegion) {
    el.srLiveRegion.textContent = message;
  }

  const toast = document.createElement('div');
  const id = `toast-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  toast.id = id;
  toast.className = 'toast-item';
  toast.setAttribute('popover', 'manual');

  const span = document.createElement('span');
  span.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost btn-sm';
  closeBtn.textContent = '关闭';
  closeBtn.setAttribute('popovertarget', id);
  closeBtn.setAttribute('popovertargetaction', 'hide');
  closeBtn.addEventListener('click', () => toast.remove());

  toast.append(span, closeBtn);
  el.toastRegion.appendChild(toast);

  if (typeof toast.showPopover === 'function') toast.showPopover();
  else toast.classList.add(':popover-open');

  setTimeout(() => {
    if (!toast.isConnected || toast.contains(document.activeElement)) return;
    if (typeof toast.hidePopover === 'function') {
      try { toast.hidePopover(); } catch { /* noop */ }
    }
    toast.remove();
  }, 4500);
}

function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
  }
}

function describeActionPlain(act) {
  if (act.type === 'mouse_move') {
    const parts = [];
    if (act.dx < 0) parts.push(`向左移 ${Math.abs(act.dx)}px`);
    if (act.dx > 0) parts.push(`向右移 ${act.dx}px`);
    if (act.dy < 0) parts.push(`向上移 ${Math.abs(act.dy)}px`);
    if (act.dy > 0) parts.push(`向下移 ${act.dy}px`);
    return parts.join('，') || '鼠标静止';
  }
  if (act.type === 'mouse_move_abs') return `移至坐标 (${act.x}, ${act.y})`;
  if (act.type === 'mouse_click') return `单击${PLAIN_TRIGGER_LABELS[act.button] || act.button}`;
  if (act.type === 'mouse_down') return `按住${PLAIN_TRIGGER_LABELS[act.button] || act.button}`;
  if (act.type === 'mouse_up') return `松开${PLAIN_TRIGGER_LABELS[act.button] || act.button}`;
  if (act.type === 'wheel') return `滚轮 ${act.deltaY > 0 ? '向上' : '向下'} ${Math.abs(act.deltaY)} 格`;
  if (act.type === 'delay') return `等待 ${act.ms}ms`;
  if (act.type === 'key_down') return `按住键盘 ${act.key}`;
  if (act.type === 'key_up') return `松开键盘 ${act.key}`;
  if (act.type === 'key_tap') return `敲击键盘 ${act.key}`;
  return act.type;
}

function populateSelects() {
  el.brandSelect.innerHTML = BRAND_REGISTRY.map(
    (b) => `<option value="${b.id}">${b.brandZh} (${b.brandEn})</option>`
  ).join('');
  el.brandSelect.value = state.brandId;

  el.protocolSelect.innerHTML = listProtocolAdapters()
    .map((a) => `<option value="${a.id}">${a.shortName}</option>`)
    .join('');
  el.protocolSelect.value = state.protocolId;

  el.macroDelayMode.innerHTML = Object.values(DELAY_MODES)
    .map((d) => `<option value="${d.id}">${d.label}</option>`)
    .join('');

  el.insKeyName.innerHTML = Object.keys(HID_KEYCODES)
    .map((k) => `<option value="${k}">${k}</option>`)
    .join('');
  el.insKeyName.value = 'Space';

  // Render beginner trigger pills
  el.triggerPillGrid.innerHTML = WIZARD_TRIGGERS.map(
    (id) => `<button type="button" class="choice-pill" data-trigger="${id}">${PLAIN_TRIGGER_LABELS[id]}</button>`
  ).join('');

  // Render beginner loop mode pills
  el.loopPillGrid.innerHTML = Object.keys(LOOP_MODES)
    .map((id) => `<button type="button" class="choice-pill" data-loop="${id}">${PLAIN_LOOP_LABELS[id]}</button>`)
    .join('');
}

async function loadPresets() {
  try {
    // Load static manifest first (100% compatible with GitHub Pages / Cloudflare Pages / Vercel subpaths)
    let res = await fetch('./presets/index.json');
    if (!res.ok) res = await fetch('/api/presets');
    if (!res.ok) return;
    const data = await res.json();
    state.presets = data.presets || [];
    el.presetChips.innerHTML = state.presets
      .map(
        (p, idx) =>
          `<button type="button" class="preset-chip ${idx === state.activePresetIdx ? 'is-active' : ''}" data-preset-idx="${idx}">${p.name}</button>`
      )
      .join('');
  } catch {
    el.presetChips.innerHTML = '';
  }
}

function renderWizardChoiceStates() {
  el.triggerPillGrid.querySelectorAll('.choice-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.trigger === state.macro.triggerButton);
  });
  el.loopPillGrid.querySelectorAll('.choice-pill').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.loop === state.macro.loopMode);
  });
  el.wizardRepeatWrap.hidden = state.macro.loopMode !== 'repeat_n';
  el.wizardRepeatCount.value = String(state.macro.repeatCount);
  el.macroSlot.value = String(state.macro.slot);
  el.macroName.value = state.macro.name;
  el.macroDelayMode.value = state.macro.delayMode;
  el.macroFixedDelay.value = String(state.macro.fixedDelayMs);
  el.fixedDelayField.hidden = state.macro.delayMode !== 'fixed';
  el.macroAutoRelease.checked = Boolean(state.macro.autoReleaseKeys);

  el.wizardMacroTitle.textContent = state.macro.name || '未命名宏';
  el.wizardMacroMeta.textContent = `共 ${state.macro.actions.length} 步`;
}

function renderWizardPlainSteps() {
  const actions = state.macro.actions;
  if (actions.length === 0) {
    el.wizardStepsList.innerHTML =
      '<span class="muted-meta">目前还没有动作，点上方“← 向左移 / → 向右移 / 单击左键”或直接拖入 JSON 文件即可。</span>';
    return;
  }

  const MAX_PILLS = 40;
  const visible = actions.slice(0, MAX_PILLS);
  const pillsHtml = visible
    .map((act, idx) => {
      const cls =
        act.type === 'mouse_move' || act.type === 'mouse_move_abs'
          ? 'is-move'
          : act.type.startsWith('mouse_') || act.type === 'wheel'
          ? 'is-mouse'
          : '';
      return `
        <span class="step-pill ${cls}">
          <span class="mono" style="color:var(--text-muted)">${idx + 1}.</span>
          <span>${describeActionPlain(act)}</span>
          <button type="button" class="step-pill-del" data-del-step="${idx}" aria-label="删除第 ${idx + 1} 步">✕</button>
        </span>`;
    })
    .join('');

  el.wizardStepsList.innerHTML =
    actions.length > MAX_PILLS
      ? `${pillsHtml}<span class="step-pill">… 其余 ${actions.length - MAX_PILLS} 步已折叠显示</span>`
      : pillsHtml;
}

function renderAdvancedActionTable() {
  const actions = state.macro.actions;
  el.actionCount.textContent = String(actions.length);
  if (actions.length === 0) {
    el.actionTbody.innerHTML =
      '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:16px;">暂无步骤</td></tr>';
    return;
  }

  const MAX_ROWS = 120;
  const rowsHtml = actions
    .slice(0, MAX_ROWS)
    .map((act, idx) => {
      let editorHtml = `<span>${describeActionPlain(act)}</span>`;
      if (act.type === 'mouse_move') {
        editorHtml = `
          <div class="inline-edit-group mono">
            dx:<input type="number" data-idx="${idx}" data-field="dx" value="${act.dx}">
            dy:<input type="number" data-idx="${idx}" data-field="dy" value="${act.dy}">
            步数:<input type="number" data-idx="${idx}" data-field="steps" value="${act.steps ?? 1}" min="1" max="64">
          </div>`;
      } else if (act.type === 'delay') {
        editorHtml = `
          <div class="inline-edit-group mono">
            <input type="number" data-idx="${idx}" data-field="ms" value="${act.ms}" min="0" max="65535"> ms
          </div>`;
      }
      return `
        <tr>
          <td class="mono">${idx + 1}</td>
          <td><span class="badge">${act.type}</span></td>
          <td>${editorHtml}</td>
          <td>
            <div class="inline-btns">
              <button type="button" class="btn btn-ghost btn-sm" data-op="up" data-idx="${idx}">↑</button>
              <button type="button" class="btn btn-ghost btn-sm" data-op="down" data-idx="${idx}">↓</button>
              <button type="button" class="btn btn-ghost btn-sm" data-op="del" data-idx="${idx}">✕</button>
            </div>
          </td>
        </tr>`;
    })
    .join('');

  el.actionTbody.innerHTML =
    actions.length > MAX_ROWS
      ? `${rowsHtml}<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:12px;">为保持页面流畅，表格仅展示前 ${MAX_ROWS} 步（共 ${actions.length} 步），完整内容可在右侧 JSON 编辑器查看。</td></tr>`
      : rowsHtml;
}

/**
 * Draws trajectory strictly using live CSS custom properties via getComputedStyle
 * (complies with tech-orator adaptive_html_pattern.md: zero hardcoded theme hex in JS).
 */
function drawTrajectoryCanvas(pathPoints) {
  const canvas = el.trajectoryCanvas;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const cs = getComputedStyle(document.documentElement);
  const gridColor = cs.getPropertyValue('--border-subtle').trim() || 'rgba(128,128,128,0.2)';
  const axisColor = cs.getPropertyValue('--text-muted').trim() || 'gray';
  const lineColor = cs.getPropertyValue('--accent-main').trim() || 'blue';
  const clickColor = cs.getPropertyValue('--ok-main').trim() || 'green';
  const endColor = cs.getPropertyValue('--err-main').trim() || 'red';

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  for (let x = 32; x < w; x += 32) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 32; y < h; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  let minX = -60, maxX = 60, minY = -40, maxY = 40;
  for (const pt of pathPoints) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  const spanX = Math.max(120, maxX - minX + 44);
  const spanY = Math.max(80, maxY - minY + 44);
  const scale = Math.min((w - 50) / spanX, (h - 44) / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const toScreen = (x, y) => [w / 2 + (x - midX) * scale, h / 2 + (y - midY) * scale];

  const [ox, oy] = toScreen(0, 0);
  ctx.strokeStyle = axisColor;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(ox, 0); ctx.lineTo(ox, h);
  ctx.moveTo(0, oy); ctx.lineTo(w, oy);
  ctx.stroke();
  ctx.setLineDash([]);

  if (pathPoints.length > 1) {
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    pathPoints.forEach((pt, idx) => {
      const [sx, sy] = toScreen(pt.x, pt.y);
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.stroke();
  }

  for (const pt of pathPoints) {
    if (pt.event && pt.event.startsWith('mouse_down')) {
      const [sx, sy] = toScreen(pt.x, pt.y);
      ctx.fillStyle = clickColor;
      ctx.beginPath(); ctx.arc(sx, sy, 4.8, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = axisColor;
  ctx.beginPath(); ctx.arc(ox, oy, 4, 0, Math.PI * 2); ctx.fill();

  const last = pathPoints[pathPoints.length - 1];
  if (last) {
    const [ex, ey] = toScreen(last.x, last.y);
    ctx.fillStyle = endColor;
    ctx.beginPath(); ctx.arc(ex, ey, 5.5, 0, Math.PI * 2); ctx.fill();
  }
}

function renderCompilationAndDiagnostics() {
  const brand = getCurrentBrand();
  const adapter = getCurrentAdapter();
  const preflight = adapter.preflight(state.macro, brand, { seed: 42 });
  state.lastCompiled = preflight;

  el.primitiveCount.textContent = String(preflight.compiled.primitives.length);
  const pct = Math.min(100, Math.round((preflight.byteLength / Math.max(1, preflight.maxBytes)) * 100));
  el.byteBudgetLabel.textContent = `${preflight.byteLength} / ${preflight.maxBytes} B`;
  el.byteBudgetFill.style.width = `${pct}%`;
  el.byteBudgetFill.classList.toggle('is-warn', pct > 80 || !preflight.ok);
  el.protocolSummaryHint.textContent = `当前适配：${brand.brandZh} · ${adapter.shortName}（共 ${preflight.packetCount} 帧报文）`;

  const previewPath = [{ x: 0, y: 0, event: 'origin' }];
  let cx = 0, cy = 0;
  for (const op of preflight.compiled.primitives) {
    if (op.type === 'mouse_move') {
      cx += op.dx; cy += op.dy;
      previewPath.push({ x: cx, y: cy, event: 'move' });
    } else if (op.type === 'mouse_down') {
      previewPath.push({ x: cx, y: cy, event: `mouse_down:${op.button}` });
    }
  }
  drawTrajectoryCanvas(previewPath);
  el.trajectoryMetrics.textContent = `单轮净位移 ΔX=${preflight.stats.totalDx}, ΔY=${preflight.stats.totalDy} · 耗时 ${preflight.stats.totalDelayMs} ms`;

  // Packet Inspector & EEPROM
  el.packetCountLabel.textContent = String(preflight.compiled.packets.length);
  el.packetList.innerHTML = preflight.compiled.packets
    .map(
      (pkt, i) => `
      <div class="packet-row">
        <div class="packet-meta">
          <span>#${i + 1} ${pkt.cmd} (Report 0x${pkt.reportId.toString(16).toUpperCase()}, ${pkt.bytes.length}B)</span>
          <span>${pkt.summary}</span>
        </div>
        <div class="packet-hex">${pkt.hex}</div>
      </div>`
    )
    .join('');

  el.eepromHexdump.textContent = transport.getFlashHexDump(adapter.getSlotAddress(state.macro.slot), 256);
  el.descriptorBox.textContent = transport.getDiagnosticReportText(brand, adapter);

  if (document.activeElement !== el.jsonEditor) {
    el.jsonEditor.value = exportMacroToJson(state.macro, true);
    el.jsonErrorMsg.textContent = '';
  }

  // Highlight SVG mouse button & onboard slots
  document.querySelectorAll('.m-btn').forEach((n) => {
    n.classList.toggle('is-bound', n.dataset.btn === state.macro.triggerButton);
  });

  const cards = [];
  for (let slot = 0; slot < 8; slot++) {
    const meta = transport.flashedSlotsMeta.get(slot);
    const decoded = adapter.decodeFromFlashImage(transport.virtualFlash, slot);
    cards.push(`
      <div class="slot-card ${decoded ? 'is-flashed' : ''}">
        <strong>槽位 #${slot} ${decoded ? '· 已写入' : '· 空'}</strong>
        ${
          decoded
            ? `<p>${meta?.name || '板载宏'}</p><p>按键：${PLAIN_TRIGGER_LABELS[decoded.triggerButton] || decoded.triggerButton} · ${decoded.byteLength} B</p>`
            : '<p>尚未写入</p>'
        }
      </div>
    `);
  }
  el.onboardSlotsList.innerHTML = cards.join('');
}

function renderTxLog() {
  if (transport.txLog.length === 0) {
    el.txLogList.innerHTML = '<div class="muted-meta">暂无收发记录。</div>';
    return;
  }
  el.txLogList.innerHTML = transport.txLog
    .map(
      (entry) => `
      <div class="packet-row">
        <div class="packet-meta">
          <span>[${entry.ts}] ${entry.direction}</span>
          <span>${entry.summary}</span>
        </div>
        ${entry.hex ? `<div class="packet-hex">${entry.hex}</div>` : ''}
      </div>`
    )
    .join('');
}

function renderVendorTable(query = '') {
  const q = query.trim().toLowerCase();
  const list = BRAND_REGISTRY.filter((b) => {
    if (!q) return true;
    return [
      b.brandZh, b.brandEn, b.officialHub, b.solutionProvider,
      ...b.mcuFamilies, ...b.vendorIds.map((v) => `0x${v.toString(16)}`), b.protocolId,
    ].join(' ').toLowerCase().includes(q);
  });

  el.vendorTbody.innerHTML = list
    .map(
      (b) => `
      <tr>
        <td><strong>${b.brandZh}</strong><br><span class="muted-meta">${b.brandEn}</span></td>
        <td>${b.officialHub}</td>
        <td>${b.solutionProvider}</td>
        <td>${b.mcuFamilies.join(' / ')}</td>
        <td class="mono">${b.vendorIds.map((v) => `0x${v.toString(16).toUpperCase().padStart(4, '0')}`).join(', ')}<br><span class="badge">${b.protocolId}</span></td>
        <td>${b.capabilities.supportsOnboardXYMove ? '<span class="badge is-ok">原生 XY 位移</span>' : '<span class="badge is-warn">公版按键/扩展XY</span>'}</td>
        <td><button type="button" class="btn btn-soft btn-sm" data-select-brand="${b.id}">选用</button></td>
      </tr>`
    )
    .join('');
}

function refreshAll() {
  renderWizardChoiceStates();
  renderWizardPlainSteps();
  renderAdvancedActionTable();
  renderCompilationAndDiagnostics();
}

function setStep1Callout(kind, html) {
  el.step1StatusBox.className = `status-callout${kind ? ` is-${kind}` : ''}`;
  el.step1StatusText.innerHTML = html;
}

function setFlashResultBanner(kind, html) {
  el.flashResultBanner.hidden = false;
  el.flashResultBanner.className = `result-banner is-${kind}`;
  el.flashResultText.innerHTML = html;
}

async function handleConnectMouse(showAllDevices = false) {
  try {
    const res = await transport.connectWebHid({ showAllDevices });
    state.protocolId = res.recommendedAdapter.id;
    el.protocolSelect.value = state.protocolId;

    // Auto-select matching brand by productName or VID so visitors don't get stuck on wrong brand
    if (res.recommendedBrand) {
      state.brandId = res.recommendedBrand.id;
      el.brandSelect.value = res.recommendedBrand.id;
    }

    el.connectionBadge.dataset.mode = 'webhid';
    el.connectionText.textContent = `已连实机: ${res.displayName || res.device.productName || 'USB Mouse'}`;
    el.btnProbeDevice.hidden = false;
    el.btnDisconnectHid.hidden = false;

    if (res.interfaceWarning) {
      setStep1Callout('warn', `<strong>接口与系统权限提示：</strong>${res.interfaceWarning}`);
    } else {
      // Automatically run a safe read-only handshake probe so user immediately knows if mouse replies
      setStep1Callout('', `已连接 <strong>${res.displayName || res.device.productName || 'USB Mouse'}</strong>，正在自动测试双向通信...`);
      const probe = await transport.probeDevice(getCurrentAdapter());
      if (probe.ok) {
        setStep1Callout(
          'ok',
          `<strong>连接并握手成功！</strong>${res.displayName || res.device.productName || '鼠标'}（已匹配 ${getCurrentAdapter().shortName}，收到 ${probe.ackCount} 帧硬件回包）。现在可以直接到第 3 步一键写入！`
        );
      } else {
        setStep1Callout(
          'warn',
          `<strong>已连上 USB，但鼠标暂未回复握手包：</strong>${probe.message}`
        );
      }
    }

    renderCompilationAndDiagnostics();
    renderTxLog();
  } catch (err) {
    showToast(err.message);
  }
}

async function handleDisconnectMouse() {
  await transport.disconnect();
  el.connectionBadge.dataset.mode = 'virtual';
  el.connectionText.textContent = '模拟体验模式';
  el.btnProbeDevice.hidden = true;
  el.btnDisconnectHid.hidden = true;
  setStep1Callout(
    '',
    '已断开实机连接，回到<strong>模拟体验模式</strong>。重新连接前请确认已退出官方驱动客户端或官方网页驱动。'
  );
  renderCompilationAndDiagnostics();
  renderTxLog();
}

function runOnboardVmSimulation() {
  const adapter = getCurrentAdapter();
  const brand = getCurrentBrand();
  const preflight = adapter.preflight(state.macro, brand, { seed: 42 });
  if (!preflight.ok) {
    showToast(`宏配置有误：${preflight.errors.join('；')}`);
    return;
  }

  adapter.applyPacketsToFlashImage(transport.virtualFlash, preflight.compiled.packets);
  transport.flashedSlotsMeta.set(state.macro.slot, {
    name: state.macro.name,
    triggerButton: state.macro.triggerButton,
    byteLength: preflight.byteLength,
    crc: preflight.compiled.crc,
    adapterId: adapter.id,
  });

  const vm = new OnboardMouseVM(adapter, transport.virtualFlash);
  const holdDurationMs = Number(el.vmHoldMs.value) || 360;
  const result = vm.simulateTrigger(state.macro.slot, { holdDurationMs });

  drawTrajectoryCanvas(result.path);
  el.trajectoryMetrics.textContent = `板载试跑完成 ${result.cyclesCompleted} 轮 · 终点 (X=${result.cursor.x}, Y=${result.cursor.y}) · 耗时 ${result.elapsedMs} ms`;
  el.vmLogOutput.textContent =
    result.log
      .slice(0, 60)
      .map((item) => `[${String(item.t).padStart(4, ' ')}ms] ${JSON.stringify(item)}`)
      .join('\n') || '(无输出事件)';

  renderCompilationAndDiagnostics();
  showToast(`板载试跑成功：已从模拟芯片反编译并运行 ${result.cyclesCompleted} 轮`);
}

function openFlashDialog() {
  const brand = getCurrentBrand();
  const adapter = getCurrentAdapter();
  const stripXY = el.flashStripXy.checked;
  const preflight = adapter.preflight(state.macro, brand, { stripXYMove: stripXY, seed: 42 });

  const modeText =
    transport.mode === 'webhid'
      ? `真实鼠标写入（${transport.device?.productName || 'USB Mouse'}）`
      : '模拟沙箱写入（当前未连接真实鼠标，仅写入虚拟板载芯片验证）';

  const warns = preflight.warnings.map((w) => `<div class="dialog-warn">${w}</div>`).join('');
  const errs = preflight.errors.map((e) => `<div class="dialog-warn">无法写入：${e}</div>`).join('');

  el.flashPreflightBody.innerHTML = `
    <p><strong>写入目标：</strong>${modeText}</p>
    <p><strong>品牌与协议：</strong>${brand.brandZh} · ${adapter.shortName}</p>
    <p><strong>绑定设置：</strong>按下 <strong>${PLAIN_TRIGGER_LABELS[state.macro.triggerButton] || state.macro.triggerButton}</strong> → 触发 <strong>${state.macro.name}</strong>（${PLAIN_LOOP_LABELS[state.macro.loopMode]}）</p>
    <p><strong>占用空间：</strong><span class="mono">${preflight.byteLength} / ${preflight.maxBytes} B</span>（共 ${preflight.packetCount} 帧报文）</p>
    ${warns}
    ${errs}
  `;
  el.btnConfirmFlash.disabled = !preflight.ok;
  if (!el.flashDialog.open) el.flashDialog.showModal();
}

async function executeFlashCommit() {
  const brand = getCurrentBrand();
  const adapter = getCurrentAdapter();
  const stripXY = el.flashStripXy.checked;
  const preflight = adapter.preflight(state.macro, brand, { stripXYMove: stripXY, seed: 42 });
  if (!preflight.ok) {
    setFlashResultBanner('err', `<strong>写入中止：</strong>${preflight.errors.join('；')}`);
    return;
  }

  try {
    const res = await transport.flashPackets(adapter, preflight.compiled.packets, {
      slot: state.macro.slot,
      name: state.macro.name,
      triggerButton: state.macro.triggerButton,
      byteLength: preflight.byteLength,
      crc: preflight.compiled.crc,
    });
    renderCompilationAndDiagnostics();
    renderTxLog();

    if (res.mode === 'virtual') {
      setFlashResultBanner(
        'ok',
        `<strong>模拟板载写入成功！</strong>已向虚拟鼠标写入 ${res.bytesWritten} B（${res.packetsSent} 帧）。如需写入真实鼠标，请先在第 1 步点击“一键连接鼠标”。`
      );
      showToast('模拟板载写入成功');
    } else if (res.hardwareConfirmed) {
      const xyUnsupported = preflight.stats.hasMouseMove && !brand.capabilities.supportsOnboardXYMove && !stripXY;
      if (xyUnsupported) {
        setFlashResultBanner(
          'warn',
          `<strong>USB 通信写入已收到 ${res.ackCount} 帧硬件确认，但请注意原厂固件限制：</strong><br>` +
            `当前目标（<strong>${brand.brandZh} / ${adapter.shortName}</strong>）原厂板载固件<strong>不支持直接执行板载相对 X/Y 鼠标移动（如 ±3px 抖动压枪）</strong>，且不同固件版本的 0x0300 宏区格式存在私有差异，因此点击触发键时可能不会产生抖动。<br>` +
            `建议：① 在「硬件诊断与 12 品牌」页点<strong>「读取 ATK 实机内存」</strong>抓出你鼠标原厂 0x0060/0x0300 字节结构以便精准适配按键宏；② 若需板载运行雷柏 X/Y 抖动宏，需使用支持原生板载位移的雷柏鼠标。`
        );
        showToast('USB 写入已确认，但 ATK 原厂固件不支持板载 X/Y 位移，请查看提示');
      } else {
        setFlashResultBanner(
          'ok',
          `<strong>写入鼠标成功！</strong>通过 ${res.usedChannel} 发送 ${res.packetsSent} 帧，已收到鼠标 <strong>${res.ackCount} 帧硬件确认回包</strong>。如点击触发键无反应，请到「硬件诊断」页点“读取 ATK 实机内存”核对原厂宏区格式。`
        );
        showToast('已写入鼠标并收到硬件确认回包');
      }
    } else {
      setFlashResultBanner(
        'warn',
        `<strong>数据已发出，但鼠标未返回硬件确认 (ACK=0)：</strong>通道 ${res.usedChannel}。<br>` +
          `常见原因：① ATK HUB 官方驱动仍在后台占用；② 无线鼠处于休眠或接收器需改选另一个同名 USB 接口；③ 该 ATK 子型号固件使用了新版私有 64B 加密指令。<br>` +
          `请点下方<strong>“复制硬件诊断报告”</strong>查看 VID/PID 与 Report 描述符。`
      );
      showToast('报文已发出但未收到硬件 ACK，请查看下方排查提示');
    }
  } catch (err) {
    renderCompilationAndDiagnostics();
    renderTxLog();
    setFlashResultBanner(
      'err',
      `<strong>写入失败：</strong>${err.message}<br>` +
        `建议排查：① 先彻底退出 ATK HUB / 雷柏驱动等官方软件；② 在第 1 步点“显示全部 USB 设备”改选另一个同名配置接口；③ 点击下方“复制硬件诊断报告”定位具体通道。`
    );
    showToast(`写入失败：${err.message}`);
  }
}

async function importFileObject(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const imported = importMacroFromText(text, file.name.replace(/\.[^.]+$/, ''));
    state.macro = imported.macros[0];
    state.activePresetIdx = -1;
    el.presetChips.querySelectorAll('.preset-chip').forEach((c) => c.classList.remove('is-active'));
    refreshAll();
    const extra = imported.compressedFrom
      ? `（原 ${imported.compressedFrom} 步重复周期已无损精简为 ${state.macro.actions.length} 步循环）`
      : `（共 ${state.macro.actions.length} 步）`;
    showToast(`导入成功 [${imported.format}]：${state.macro.name}${extra}`);
  } catch (err) {
    showToast(`导入失败：${err.message}`);
  }
}

// Live Recording Helpers
function recordDelaySinceLast() {
  const now = performance.now();
  if (state.recordLastTs > 0) {
    const delta = Math.round(now - state.recordLastTs);
    if (delta >= 8) state.macro.actions.push({ type: 'delay', ms: Math.min(10000, delta) });
  }
  state.recordLastTs = now;
}

function flushRecordMove() {
  if (state.recordAccumDx !== 0 || state.recordAccumDy !== 0) {
    state.macro.actions.push({
      type: 'mouse_move',
      dx: Math.round(state.recordAccumDx),
      dy: Math.round(state.recordAccumDy),
      steps: 1,
      intervalMs: 0,
    });
    state.recordAccumDx = 0;
    state.recordAccumDy = 0;
  }
}

function onRecKeyDown(e) {
  if (!state.recording || e.repeat) return;
  e.preventDefault();
  flushRecordMove();
  recordDelaySinceLast();
  const r = validateMacro({ actions: [{ type: 'key_down', key: e.code }] });
  if (r.valid && r.macro.actions[0]) {
    state.macro.actions.push(r.macro.actions[0]);
    refreshAll();
  }
}

function onRecKeyUp(e) {
  if (!state.recording) return;
  e.preventDefault();
  flushRecordMove();
  recordDelaySinceLast();
  const r = validateMacro({ actions: [{ type: 'key_up', key: e.code }] });
  if (r.valid && r.macro.actions[0]) {
    state.macro.actions.push(r.macro.actions[0]);
    refreshAll();
  }
}

function toggleRecording() {
  state.recording = !state.recording;
  el.recordPad.hidden = !state.recording;
  el.wizToggleRecord.textContent = state.recording ? '停止录制' : '实时录制';
  if (state.recording) {
    state.recordLastTs = 0;
    state.recordAccumDx = 0;
    state.recordAccumDy = 0;
    window.addEventListener('keydown', onRecKeyDown);
    window.addEventListener('keyup', onRecKeyUp);
    showToast('已开始录制，请在红色虚线框内移动鼠标、点击或按键盘');
  } else {
    flushRecordMove();
    window.removeEventListener('keydown', onRecKeyDown);
    window.removeEventListener('keyup', onRecKeyUp);
    refreshAll();
    showToast('录制完成，步骤已添加到列表');
  }
}

async function copyDiagnosticsToClipboard(verdictOverride = null) {
  if (verdictOverride) state.xyVerdict = verdictOverride;
  const baseReport = transport.getDiagnosticReportText(getCurrentBrand(), getCurrentAdapter());
  const report =
    `【OmniMouse 公网雷柏 XY 位移兼容实测结果】\n` +
    `实测结论: ${state.xyVerdict}\n` +
    `测试宏: ${state.macro.name} (触发键: ${state.macro.triggerButton}, 含 XY 位移: ${state.lastCompiled?.stats?.hasMouseMove ? '是' : '否'})\n\n` +
    baseReport;
  try {
    await navigator.clipboard.writeText(report);
    showToast(`已复制实测报告（结论：${state.xyVerdict}），可直接粘贴分享`);
  } catch {
    switchTab('diag');
    el.descriptorBox.textContent = report;
    showToast('已生成实测报告，可在诊断框中手动复制');
  }
}

function bindEvents() {
  transport.onLog = () => renderTxLog();

  // Segmented top tabs
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Theme toggle (syncs localStorage & repaints Canvas)
  el.btnThemeToggle.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = cur ? (cur === 'dark' ? 'light' : 'dark') : prefersDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('omnimouse-theme', next); } catch { /* noop */ }
    renderCompilationAndDiagnostics();
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    renderCompilationAndDiagnostics();
  });

  // Brand & Protocol
  el.brandSelect.addEventListener('change', () => {
    state.brandId = el.brandSelect.value;
    const brand = getCurrentBrand();
    state.protocolId = brand.protocolId;
    el.protocolSelect.value = state.protocolId;
    renderCompilationAndDiagnostics();
    showToast(`已切换品牌：${brand.brandZh}（自动匹配 ${getCurrentAdapter().shortName}）`);
  });

  el.protocolSelect.addEventListener('change', () => {
    state.protocolId = el.protocolSelect.value;
    renderCompilationAndDiagnostics();
  });

  // Step 1 WebHID Connect / Probe / Disconnect
  el.btnConnectHid.addEventListener('click', () => handleConnectMouse(false));
  el.btnConnectAll.addEventListener('click', () => handleConnectMouse(true));
  el.btnDisconnectHid.addEventListener('click', handleDisconnectMouse);
  el.btnProbeDevice.addEventListener('click', async () => {
    const probe = await transport.probeDevice(getCurrentAdapter());
    setStep1Callout(probe.ok ? 'ok' : 'warn', `<strong>通信测试结果：</strong>${probe.message}`);
    renderCompilationAndDiagnostics();
    renderTxLog();
  });

  // Step 2 Preset Chips
  el.presetChips.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-preset-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.presetIdx);
    const preset = state.presets[idx];
    if (!preset) return;
    const { valid, macro } = validateMacro(preset);
    if (valid) {
      state.activePresetIdx = idx;
      state.macro = macro;
      el.presetChips.querySelectorAll('.preset-chip').forEach((c, i) => c.classList.toggle('is-active', i === idx));
      refreshAll();
      showToast(`已载入模板：${macro.name}`);
    }
  });

  // Drag & drop + file picker
  el.btnImportFile.addEventListener('click', (e) => { e.stopPropagation(); el.jsonFileInput.click(); });
  el.dropZone.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    el.jsonFileInput.click();
  });
  el.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.jsonFileInput.click(); }
  });
  el.dropZone.addEventListener('dragover', (e) => { e.preventDefault(); el.dropZone.classList.add('is-dragover'); });
  el.dropZone.addEventListener('dragleave', () => el.dropZone.classList.remove('is-dragover'));
  el.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.dropZone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    importFileObject(file);
  });
  el.jsonFileInput.addEventListener('change', (e) => {
    importFileObject(e.target.files?.[0]);
    el.jsonFileInput.value = '';
  });

  el.btnExportJson.addEventListener('click', (e) => {
    e.stopPropagation();
    const json = exportMacroToJson(state.macro, true);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.macro.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'macro'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出通用 UMM-JSON 宏文件');
  });

  el.btnExportRapoo.addEventListener('click', (e) => {
    e.stopPropagation();
    const json = exportMacroToRapooAHubJson(state.macro, true);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.macro.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'macro'}_AHub.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出雷柏 AHub 官方兼容 JSON');
  });

  el.btnNewMacro.addEventListener('click', (e) => {
    e.stopPropagation();
    state.macro = createEmptyMacro({ name: '我的自定义宏' });
    state.activePresetIdx = -1;
    el.presetChips.querySelectorAll('.preset-chip').forEach((c) => c.classList.remove('is-active'));
    refreshAll();
  });

  // Trigger & Loop visual pill pickers
  el.triggerPillGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-trigger]');
    if (!btn) return;
    state.macro.triggerButton = btn.dataset.trigger;
    refreshAll();
  });

  el.loopPillGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-loop]');
    if (!btn) return;
    state.macro.loopMode = btn.dataset.loop;
    refreshAll();
  });

  el.wizardRepeatCount.addEventListener('input', () => {
    state.macro.repeatCount = Math.max(1, Math.min(255, Number(el.wizardRepeatCount.value) || 1));
    renderCompilationAndDiagnostics();
  });

  el.macroSlot.addEventListener('change', () => {
    state.macro.slot = Number(el.macroSlot.value);
    renderCompilationAndDiagnostics();
  });

  // Quick add pills
  el.wizAddLeft.addEventListener('click', () => {
    state.macro.actions.push({ type: 'mouse_move', dx: -50, dy: 0, steps: 2, intervalMs: 10 });
    refreshAll();
  });
  el.wizAddRight.addEventListener('click', () => {
    state.macro.actions.push({ type: 'mouse_move', dx: 50, dy: 0, steps: 2, intervalMs: 10 });
    refreshAll();
  });
  el.wizAddDown.addEventListener('click', () => {
    state.macro.actions.push({ type: 'mouse_move', dx: 0, dy: 12, steps: 1, intervalMs: 0 });
    refreshAll();
  });
  el.wizAddClick.addEventListener('click', () => {
    state.macro.actions.push({ type: 'mouse_click', button: 'left', durationMs: 24 });
    refreshAll();
  });
  el.wizAddDelay.addEventListener('click', () => {
    state.macro.actions.push({ type: 'delay', ms: 30 });
    refreshAll();
  });
  el.wizToggleRecord.addEventListener('click', toggleRecording);

  // Record pad mouse events
  const btnMap = { 0: 'left', 1: 'middle', 2: 'right', 3: 'back', 4: 'forward' };
  el.recordPad.addEventListener('mousedown', (e) => {
    if (!state.recording) return;
    e.preventDefault();
    flushRecordMove();
    recordDelaySinceLast();
    state.macro.actions.push({ type: 'mouse_down', button: btnMap[e.button] || 'left' });
    refreshAll();
  });
  el.recordPad.addEventListener('mouseup', (e) => {
    if (!state.recording) return;
    e.preventDefault();
    flushRecordMove();
    recordDelaySinceLast();
    state.macro.actions.push({ type: 'mouse_up', button: btnMap[e.button] || 'left' });
    refreshAll();
  });
  el.recordPad.addEventListener('mousemove', (e) => {
    if (!state.recording) return;
    state.recordAccumDx += e.movementX || 0;
    state.recordAccumDy += e.movementY || 0;
    if (Math.abs(state.recordAccumDx) >= 14 || Math.abs(state.recordAccumDy) >= 14) {
      recordDelaySinceLast();
      flushRecordMove();
      refreshAll();
    }
  });
  el.recordPad.addEventListener('contextmenu', (e) => e.preventDefault());

  // Delete single step pill in wizard
  el.wizardStepsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-del-step]');
    if (!btn) return;
    state.macro.actions.splice(Number(btn.dataset.delStep), 1);
    refreshAll();
  });

  // Step 3 VM & Flash
  el.vmHoldMs.addEventListener('input', () => { el.vmHoldVal.textContent = `${el.vmHoldMs.value} ms`; });
  el.btnRunOnboardVm.addEventListener('click', runOnboardVmSimulation);
  el.btnOpenFlash.addEventListener('click', openFlashDialog);
  el.flashStripXy.addEventListener('change', () => { if (el.flashDialog.open) openFlashDialog(); });
  el.flashDialog.addEventListener('close', () => {
    const choice = el.flashDialog.returnValue;
    el.flashDialog.returnValue = '';
    if (choice === 'confirm') executeFlashCommit();
  });

  el.btnVerdictPass.addEventListener('click', () => copyDiagnosticsToClipboard('支持雷柏 XY 板载位移（光标实测会动）'));
  el.btnVerdictFail.addEventListener('click', () => copyDiagnosticsToClipboard('不支持板载 XY 位移（实测光标未动 / 仅按键生效）'));
  el.btnCopyDiag.addEventListener('click', () => copyDiagnosticsToClipboard());
  el.btnCopyDiag2.addEventListener('click', () => copyDiagnosticsToClipboard());
  el.btnGotoDiag.addEventListener('click', () => switchTab('diag'));

  // Advanced editor bindings
  el.macroName.addEventListener('input', () => {
    state.macro.name = el.macroName.value || '未命名宏';
    renderWizardChoiceStates();
    renderCompilationAndDiagnostics();
  });
  el.macroDelayMode.addEventListener('change', () => {
    state.macro.delayMode = el.macroDelayMode.value;
    el.fixedDelayField.hidden = state.macro.delayMode !== 'fixed';
    renderCompilationAndDiagnostics();
  });
  el.macroFixedDelay.addEventListener('input', () => {
    state.macro.fixedDelayMs = Math.max(0, Math.min(65535, Number(el.macroFixedDelay.value) || 0));
    renderCompilationAndDiagnostics();
  });
  el.macroAutoRelease.addEventListener('change', () => {
    state.macro.autoReleaseKeys = el.macroAutoRelease.checked;
    renderCompilationAndDiagnostics();
  });

  el.btnInsertMove.addEventListener('click', () => {
    state.macro.actions.push({
      type: 'mouse_move',
      dx: Number(el.insDx.value) || 0,
      dy: Number(el.insDy.value) || 0,
      steps: Math.max(1, Number(el.insMoveSteps.value) || 1),
      intervalMs: Math.max(0, Number(el.insMoveInterval.value) || 0),
    });
    refreshAll();
  });
  el.btnInsertMouse.addEventListener('click', () => {
    const type = el.insMouseType.value;
    const button = el.insMouseBtn.value;
    const val = Number(el.insMouseVal.value) || 20;
    if (type === 'wheel') state.macro.actions.push({ type: 'wheel', deltaY: Math.max(-127, Math.min(127, val)), deltaX: 0 });
    else if (type === 'mouse_click') state.macro.actions.push({ type: 'mouse_click', button, durationMs: Math.max(1, val) });
    else state.macro.actions.push({ type, button });
    refreshAll();
  });
  el.btnInsertKey.addEventListener('click', () => {
    const type = el.insKeyType.value;
    const key = el.insKeyName.value;
    state.macro.actions.push(type === 'key_tap' ? { type, key, durationMs: 25 } : { type, key });
    refreshAll();
  });
  el.btnInsertDelay.addEventListener('click', () => {
    state.macro.actions.push({ type: 'delay', ms: Math.max(1, Number(el.insDelayMs.value) || 20) });
    refreshAll();
  });

  const scaleDelays = (f) => {
    for (const act of state.macro.actions) {
      if (act.type === 'delay') act.ms = Math.max(1, Math.round(act.ms * f));
      if (act.intervalMs) act.intervalMs = Math.max(1, Math.round(act.intervalMs * f));
      if (act.durationMs) act.durationMs = Math.max(1, Math.round(act.durationMs * f));
    }
    refreshAll();
  };
  el.btnScaleFaster.addEventListener('click', () => scaleDelays(0.8));
  el.btnScaleSlower.addEventListener('click', () => scaleDelays(1.25));
  el.btnInsertLrSweep.addEventListener('click', () => {
    state.macro.actions.push(
      { type: 'mouse_move', dx: -80, dy: 0, steps: 4, intervalMs: 10 },
      { type: 'delay', ms: 20 },
      { type: 'mouse_move', dx: 160, dy: 0, steps: 8, intervalMs: 10 },
      { type: 'delay', ms: 20 },
      { type: 'mouse_move', dx: -80, dy: 0, steps: 4, intervalMs: 10 }
    );
    refreshAll();
  });

  el.actionTbody.addEventListener('change', (e) => {
    const t = e.target;
    if (!t.dataset.field) return;
    const act = state.macro.actions[Number(t.dataset.idx)];
    if (act) {
      act[t.dataset.field] = Number(t.value) || 0;
      renderWizardPlainSteps();
      renderCompilationAndDiagnostics();
    }
  });
  el.actionTbody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-op]');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const op = btn.dataset.op;
    const arr = state.macro.actions;
    if (op === 'del') arr.splice(idx, 1);
    if (op === 'up' && idx > 0) [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
    if (op === 'down' && idx < arr.length - 1) [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
    refreshAll();
  });

  el.btnApplyJson.addEventListener('click', () => {
    try {
      const imp = importMacroFromText(el.jsonEditor.value, state.macro.name);
      state.macro = imp.macros[0];
      el.jsonErrorMsg.textContent = '';
      refreshAll();
      showToast('JSON 修改已生效');
    } catch (err) {
      el.jsonErrorMsg.textContent = `JSON 格式有误：${err.message}`;
    }
  });

  // Mouse SVG & Performance
  document.querySelectorAll('.m-btn').forEach((node) => {
    node.addEventListener('click', () => {
      state.macro.triggerButton = node.dataset.btn;
      refreshAll();
      showToast(`已绑定触发键：${PLAIN_TRIGGER_LABELS[node.dataset.btn] || node.dataset.btn}`);
    });
  });

  el.perfDpi.addEventListener('input', () => { el.perfDpiVal.textContent = el.perfDpi.value; });
  el.perfDpiY.addEventListener('input', () => { el.perfDpiYVal.textContent = el.perfDpiY.value; });
  el.perfDebounce.addEventListener('input', () => { el.perfDebounceVal.textContent = `${el.perfDebounce.value} ms`; });
  el.btnFlashPerf.addEventListener('click', async () => {
    try {
      const pkts = getCurrentAdapter().buildDpiAndPerformancePackets({
        dpi: Number(el.perfDpi.value),
        dpiY: Number(el.perfDpiY.value),
        pollingRate: Number(el.perfPolling.value),
        lodMm: Number(el.perfLod.value),
        debounceMs: Number(el.perfDebounce.value),
        motionSync: el.perfMotionSync.checked,
        rippleControl: el.perfRipple.checked,
      });
      await transport.flashPackets(getCurrentAdapter(), pkts);
      renderTxLog();
      showToast('已写入 DPI 与性能参数到板载内存');
    } catch (err) {
      showToast(`写入性能失败：${err.message}`);
    }
  });

  el.btnQueryStatus.addEventListener('click', async () => {
    const probe = await transport.probeDevice(getCurrentAdapter());
    renderCompilationAndDiagnostics();
    renderTxLog();
    showToast(probe.message);
  });

  el.btnReadRealEeprom.addEventListener('click', async () => {
    try {
      const adapter = getCurrentAdapter();
      showToast('正在安全只读抓取鼠标 0x0060 按键表与 0x0300 宏区...');
      const btnDump = await transport.readRealEepromRange(adapter, 0x0060, 40);
      const macroDump = await transport.readRealEepromRange(adapter, 0x0300, 100);
      el.eepromHexdump.textContent = `=== 实机只读按键表 (0x0060) ===\n${btnDump}\n\n=== 实机只读宏存储区 (0x0300) ===\n${macroDump}`;
      renderTxLog();
      showToast('已读回鼠标真实板载内存，请查看下方转储或复制诊断报告');
    } catch (err) {
      showToast(`读取失败：${err.message}`);
    }
  });

  el.btnRestoreButtons.addEventListener('click', async () => {
    try {
      const adapter = getCurrentAdapter();
      if (typeof adapter.buildRestoreDefaultButtonsPackets !== 'function') {
        showToast('当前协议暂不支持一键恢复默认按键');
        return;
      }
      const pkts = adapter.buildRestoreDefaultButtonsPackets();
      const res = await transport.flashPackets(adapter, pkts);
      renderTxLog();
      showToast(`已恢复默认左/右/中/侧键映射（发送 ${res.packetsSent} 帧，ACK=${res.ackCount}）`);
    } catch (err) {
      showToast(`恢复失败：${err.message}`);
    }
  });

  el.vendorSearch.addEventListener('input', () => renderVendorTable(el.vendorSearch.value));
  el.vendorTbody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-select-brand]');
    if (!btn) return;
    const brand = getBrandById(btn.dataset.selectBrand);
    state.brandId = brand.id;
    state.protocolId = brand.protocolId;
    el.brandSelect.value = brand.id;
    el.protocolSelect.value = brand.protocolId;
    renderCompilationAndDiagnostics();
    switchTab('wizard');
    showToast(`已切换为 ${brand.brandZh} 方案`);
  });
}

async function init() {
  installDialogLightDismissFallback();
  populateSelects();
  renderVendorTable();
  bindEvents();
  await loadPresets();
  refreshAll();
  renderTxLog();
}

init();
