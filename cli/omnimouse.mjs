#!/usr/bin/env node
/**
 * OmniMouse Hub CLI — 通用板载鼠标宏编译、报文检视与板载仿真工具
 *
 * Usage:
 *   node cli/omnimouse.mjs list-brands
 *   node cli/omnimouse.mjs compile <macro.json> --brand rapoo [--protocol compx] [--strip-xy] [--out-bin file.bin]
 *   node cli/omnimouse.mjs simulate <macro.json> --brand rapoo [--hold-ms 400]
 */

import fs from 'node:fs';
import path from 'node:path';
import { importMacroFromText } from '../src/core/macro-schema.js';
import { OnboardMouseVM } from '../src/core/onboard-vm.js';
import { BRAND_REGISTRY, getBrandById } from '../src/core/vendor-registry.js';
import { getProtocolAdapter } from '../src/protocols/index.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function printHelp() {
  console.log(`
OmniMouse Hub CLI — 通用鼠标板载宏编译与验证工具

命令:
  list-brands                                  列出全部 12 个鼠标品牌的方案商、主控与默认协议
  compile <file> [--brand id] [--protocol id]  导入 JSON/CSV，编译为板载 EEPROM 字节码与 HID 报文
                 [--strip-xy] [--out-bin out.bin]
  simulate <file> [--brand id] [--hold-ms N]   将编译后的报文烧录至虚拟板载 Flash，断开 JSON 后运行板载 VM 验证

示例:
  node cli/omnimouse.mjs list-brands
  node cli/omnimouse.mjs compile presets/rapoo_lr_strafe_combo.json --brand rapoo
  node cli/omnimouse.mjs compile presets/rapoo_lr_strafe_combo.json --brand atk
  node cli/omnimouse.mjs simulate presets/quick_turn_180_right.json --brand rapoo --hold-ms 300
`);
}

function cmdListBrands() {
  console.log('\n=== 12 大主流鼠标品牌方案商与板载协议矩阵 ===\n');
  for (const b of BRAND_REGISTRY) {
    const vids = b.vendorIds.map((v) => `0x${v.toString(16).padStart(4, '0').toUpperCase()}`).join(', ');
    console.log(
      `[${b.id.padEnd(11)}] ${b.brandZh} (${b.brandEn})\n` +
      `  方案商  : ${b.solutionProvider}\n` +
      `  主控MCU : ${b.mcuFamilies.join(' / ')}\n` +
      `  VID/协议: ${vids}  ->  ${b.protocolId}\n` +
      `  板载能力: ${b.capabilities.maxMacroSlots}槽 / ${b.capabilities.maxMacroBytes}B / 原生XY位移=${b.capabilities.supportsOnboardXYMove ? '是' : '需扩展固件'}\n`
    );
  }
}

function loadMacroFile(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`找不到文件: ${abs}`);
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const imported = importMacroFromText(raw, path.basename(abs, path.extname(abs)));
  return imported;
}

function cmdCompile(args) {
  const filePath = args._[1];
  if (!filePath) throw new Error('请指定要导入的 JSON/CSV 宏文件路径。');

  const imported = loadMacroFile(filePath);
  const macro = imported.macros[0];
  const brand = getBrandById(args.brand || 'rapoo');
  const adapter = getProtocolAdapter(args.protocol || brand.protocolId);
  const preflight = adapter.preflight(macro, brand, {
    stripXYMove: Boolean(args['strip-xy']),
    seed: 42,
  });

  console.log(`\n=== OmniMouse 板载宏编译报告 ===`);
  console.log(`导入格式  : ${imported.format}`);
  console.log(`宏名称    : ${macro.name}`);
  console.log(`目标品牌  : ${brand.brandZh} (${brand.brandEn})`);
  console.log(`底层协议  : ${adapter.name}`);
  console.log(`绑定触发  : 按键 [${macro.triggerButton}] -> 板载槽位 #${macro.slot} (0x${adapter.getSlotAddress(macro.slot).toString(16).toUpperCase()})`);
  console.log(`循环模式  : ${macro.loopMode} (repeatCount=${macro.repeatCount})`);
  console.log(`字节码大小: ${preflight.byteLength} B / ${preflight.maxBytes} B (CRC16=0x${preflight.compiled.crc.toString(16).padStart(4, '0').toUpperCase()})`);
  console.log(`单轮位移  : ΔX=${preflight.stats.totalDx}, ΔY=${preflight.stats.totalDy} | 单轮延时=${preflight.stats.totalDelayMs}ms`);

  if (preflight.warnings.length > 0) {
    console.log('\n[预检提示]');
    preflight.warnings.forEach((w) => console.log(`  ! ${w}`));
  }
  if (!preflight.ok) {
    console.log('\n[预检错误]');
    preflight.errors.forEach((e) => console.log(`  x ${e}`));
    process.exitCode = 1;
    return;
  }

  console.log(`\n--- 生成 HID 烧录报文 (${preflight.compiled.packets.length} 帧) ---`);
  preflight.compiled.packets.forEach((pkt, i) => {
    console.log(`#${i + 1} [${pkt.cmd}] Report=0x${pkt.reportId.toString(16).toUpperCase()} (${pkt.bytes.length}B) - ${pkt.summary}`);
    console.log(`   HEX: ${pkt.hex}`);
  });

  if (args['out-bin']) {
    const outPath = path.resolve(args['out-bin']);
    fs.writeFileSync(outPath, preflight.compiled.bytecode);
    console.log(`\n已导出原始板载字节码镜像: ${outPath} (${preflight.compiled.bytecode.length} bytes)`);
  }
}

function cmdSimulate(args) {
  const filePath = args._[1];
  if (!filePath) throw new Error('请指定要仿真的 JSON/CSV 宏文件路径。');

  const imported = loadMacroFile(filePath);
  const macro = imported.macros[0];
  const brand = getBrandById(args.brand || 'rapoo');
  const adapter = getProtocolAdapter(args.protocol || brand.protocolId);
  const preflight = adapter.preflight(macro, brand, { seed: 42 });

  if (!preflight.ok) {
    throw new Error(`编译失败: ${preflight.errors.join('; ')}`);
  }

  // Step 1: Flash packets into virtual EEPROM
  const flashMap = new Map();
  const written = adapter.applyPacketsToFlashImage(flashMap, preflight.compiled.packets);

  // Step 2: Run Onboard VM reading ONLY raw Flash bytes (no reference to original JSON)
  const vm = new OnboardMouseVM(adapter, flashMap);
  const holdDurationMs = Number(args['hold-ms']) || 360;
  const result = vm.simulateTrigger(macro.slot, { holdDurationMs });

  console.log(`\n=== 脱离驱动·板载独立运行仿真报告 ===`);
  console.log(`目标协议  : ${adapter.name}`);
  console.log(`Flash写入 : ${written} 字节 @ 0x${adapter.getSlotAddress(macro.slot).toString(16).toUpperCase()}`);
  console.log(`模拟按住  : ${holdDurationMs} ms | 循环模式: ${result.loopModeLabel}`);
  console.log(`完成轮次  : ${result.cyclesCompleted} 轮 | 总耗时: ${result.elapsedMs} ms | 停止原因: ${result.stoppedReason}`);
  console.log(`光标终点  : X=${result.cursor.x}, Y=${result.cursor.y}`);
  console.log(`\n--- 硬件自主发出的 HID 事件流 (前 25 条) ---`);
  result.log.slice(0, 25).forEach((ev) => {
    const t = `${String(ev.t).padStart(4, ' ')}ms`;
    console.log(`  [${t}] ${JSON.stringify(ev)}`);
  });
  if (result.log.length > 25) {
    console.log(`  ... 共 ${result.log.length} 条硬件事件`);
  }
}

try {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || cmd === 'help' || args.help) {
    printHelp();
  } else if (cmd === 'list-brands') {
    cmdListBrands();
  } else if (cmd === 'compile') {
    cmdCompile(args);
  } else if (cmd === 'simulate') {
    cmdSimulate(args);
  } else {
    console.error(`未知命令: ${cmd}`);
    printHelp();
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`执行出错: ${err.message}`);
  process.exitCode = 1;
}
