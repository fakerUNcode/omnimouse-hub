# OmniMouse Hub — 跨品牌通用板载鼠标驱动程序

一套基于 **WebHID 网页直连 + 模块化硬件协议编译器 + 虚拟板载固件验证引擎** 的通用鼠标驱动与板载宏烧录程序，覆盖 **ATK、迈从 (MCHOSE)、赛洛斯 (SCYROX)、由刃 (Oyrein)、VGN、雷柏 (Rapoo)、前行者 (EWEADN)、达尔优 (Dareu)、贱驴 (JamesDonkey)、达摩鲨 (Darmoshark)、狼蛛 (AULA)、渴创 (Keychron)** 共 12 大主流鼠标品牌方案。

---

## 核心特性

1. **12 品牌方案商调研与 5 套底层硬件协议适配**
   - 详见 [docs/VENDOR_SOLUTIONS.md](docs/VENDOR_SOLUTIONS.md)。
   - 内置 5 套协议适配器：
     - `rapoo`：**雷柏 0x24AE**（A Hub / V+Wireless 参考标准，64B Report `0x08`，写入 `0xFC00+` Flash 宏区）
     - `compx`：**容圆 / CompX 17 字节 `0x08` 协议**（ATK / VGN / 赛洛斯 / 由刃 / 达摩鲨，精确实现 `sum(buf[0..16]) % 256 == 0x55` 校验与 `0x07` 写 EEPROM）
     - `mchose_realtek`：**迈从 / Realtek 瑞昱协议**（`0x11` 20B 短包 + `0x12` 64B 长包 + `^ 0xFF` 按位取反帧）
     - `keychron_via`：**渴创 Keychron Launcher / QMK-VIA 协议**（`0x3434`，`0xFFC1` / 32B Raw HID `0x0E` 动态宏缓冲）
     - `generic_hid`：**博通 BK3633 / 泰凌微 / 华为星闪 / 中颖通用 64B HID 协议**（狼蛛 / 达尔优 / 前行者 / 贱驴）
2. **导入 JSON / CSV 文件直接板载运行（烧录后可关闭驱动）**
   - 开放人类可读的 **UMM-JSON v1.0** 通用宏格式，同时兼容纯动作数组 JSON、旧版 `events` JSON 以及 `dx,dy,delay_ms` CSV 轨迹文件。
   - 导入后自动编译为目标鼠标协议的板载字节码并分包写入板载 EEPROM/Flash，烧录完成后可完全关闭浏览器/驱动独立运行。
3. **以雷柏鼠标为参考标准，实现完整鼠标宏能力**
   - **鼠标左右/上下相对移动 (`mouse_move`)**：支持任意 `dx`（负值向左、正值向右）、`dy`（负值向上、正值向下）、分段平滑插值 (`steps`, `intervalMs`)，并自动将超过 ±127 的大位移无损分片为合规 `int8` HID 硬件帧。
   - **完整键鼠与滚轮指令**：键盘按下/弹起/敲击（全量 USB HID 键码表）、鼠标 5 键按下/弹起/单击、垂直与水平滚轮、绝对坐标。
   - **雷柏全部 5 种循环触发模式**：`once`（单次）、`repeat_n`（1–255 次）、`hold_loop`（按住循环松开即停）、`hold_finish_loop`（按住循环完成本轮再停）、`toggle`（开关循环）。
   - **延时与防卡键保护**：实录延时、固定延时、零延时、随机抖动区间，支持结束/中断时自动释放所有未弹起按键。
4. **烧录前安全预检 & 脱离驱动板载虚拟机验证**
   - 内置 `OnboardMouseVM`：直接从烧录后的原始 EEPROM 十六进制字节反编译并模拟硬件自主执行，配合 Canvas 位移轨迹图，无需插实机也能完整验证每个协议的编解码与板载执行正确性。

---

## 在线公网实测地址（免安装 · Chrome / Edge 打开）

- **GitHub Pages HTTPS 在线版**：`https://fakeruncode.github.io/omnimouse-hub/`
- 任何人都可直接用 Chrome / Edge 打开上述链接，默认载入安全的「±12px 左右抖动测试宏（仅绑定后退侧键，不改左键）」，实测自己的鼠标是否原生支持写入雷柏 XY 位移板载指令，并一键复制实测兼容报告。

---

## 快速启动（本地运行）

环境要求：Node.js >= 20（零第三方 npm 依赖，开箱即用）。

### 1. 一键启动 WebHID 可视化通用驱动工作台

- **Windows 一键启动（推荐）**：直接双击项目根目录下的 [`启动驱动.bat`](启动驱动.bat)，脚本将自动启动本地服务并优先使用 Chrome / Edge 打开驱动界面（若服务已在运行会自动复用现有实例，端口被占用时自动递增）。
- **命令行启动**：

```bash
npm start
```

使用 **Chrome 或 Edge** 打开 `http://127.0.0.1:8765`：
- 可直接点击 **「导入 JSON / CSV」** 或载入内置示例（如 `presets/rapoo_lr_strafe_combo.json`）。
- 点击 **「脱离驱动·板载执行验证」** 在虚拟板载 Flash 沙箱中验证轨迹与循环模式。
- 插入鼠标并点击 **「连接 WebHID 实机」** → **「烧录至板载内存」** 即可完成预检并写入实机。

### 2. 使用命令行工具 (CLI)

```bash
# 查看 12 品牌方案商与协议矩阵
node cli/omnimouse.mjs list-brands

# 将 JSON 宏编译为雷柏或 ATK/CompX 的 HID 板载烧录报文
node cli/omnimouse.mjs compile presets/rapoo_lr_strafe_combo.json --brand rapoo
node cli/omnimouse.mjs compile presets/rapoo_lr_strafe_combo.json --brand atk

# 在脱离 JSON 的虚拟板载 EEPROM 中仿真运行
node cli/omnimouse.mjs simulate presets/quick_turn_180_right.json --brand rapoo --hold-ms 300
```

### 3. 运行自动化测试

```bash
npm test
```
