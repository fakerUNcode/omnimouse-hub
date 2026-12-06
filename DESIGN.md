---
name: OmniMouse Hub Gemini Tactile Design System
reference: VoltAgent/awesome-design-md (Google Gemini) + tech-orator Gaussian Blur & Matte Surfaces
colors:
  light:
    bg_page: "#FAF9F6"
    bg_shell: "#F0F4F9"
    surface_card: "#FFFFFF"
    surface_blur: "rgba(255, 255, 255, 0.80)"
    surface_recessed: "#EEF3FA"
    border_subtle: "#E3E5E8"
    text_main: "#1F1F1F"
    text_sub: "#444746"
    text_muted: "#6E7275"
    accent_main: "#1A73E8"
    accent_deep: "#0B57D0"
    accent_soft: "#EDF4FF"
    accent_glow: "rgba(168, 199, 250, 0.34)"
    ok: "#137333"
    warn: "#C5221F"
  dark:
    bg_page: "#131314"
    bg_shell: "#1E1F20"
    surface_card: "#1E1F20"
    surface_elevated: "#282A2C"
    surface_blur: "rgba(30, 31, 32, 0.82)"
    surface_recessed: "#131314"
    border_subtle: "rgba(227, 227, 227, 0.12)"
    text_main: "#E3E3E3"
    text_sub: "#C4C7C5"
    text_muted: "#9AA0A6"
    accent_main: "#8AB4F8"
    accent_deep: "#A8C7FA"
    accent_soft: "rgba(138, 180, 248, 0.14)"
    accent_glow: "rgba(138, 180, 248, 0.16)"
    ok: "#81C995"
    warn: "#F28B82"
typography:
  sans: '"Google Sans", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  mono: '"JetBrains Mono", "Cascadia Code", Consolas, monospace'
radius:
  pill: "999px"
  card: "22px"
  control: "14px"
  recessed: "16px"
spacing:
  unit: "8px"
elevation:
  blur_floating: "blur(22px)"
  spring: "cubic-bezier(0.34, 1.56, 0.64, 1)"
---

# OmniMouse Hub — DESIGN.md (Gemini 风格 · 新手友好板载鼠标驱动)

## 1. Overview / Visual Theme & Atmosphere
采用 `VoltAgent/awesome-design-md` 的 **Google Gemini** 视觉语言与本地 `tech-orator` 的 **局部高斯模糊悬浮控件 + 哑光发丝线实体表面（严禁液态玻璃）** 规范：
- 暖米白画布（`#FAF9F6`）叠加柔和天蓝环境微光（`--accent-glow`）与极浅工程网格背板，营造清爽、克制、零压迫感的新手友好工作空间。
- 摒弃传统游戏外设驱动的暗黑赛博霓虹堆砌与复杂专业表单，核心流程聚焦为「**1. 连接鼠标 → 2. 选/导宏 → 3. 一键写入**」三步傻瓜式向导，专业 HEX 报文与 EEPROM 诊断收纳于独立高级页签。

## 2. Color Palette & Semantic Roles
- **Light Mode**：暖米白底 `#FAF9F6`、柔和蓝灰壳体 `#F0F4F9`、纯白哑光内容卡片 `#FFFFFF`、内凹槽 `#EEF3FA`、Gemini 蓝主操作 `#1A73E8` / `#0B57D0`、高对比深墨正文 `#1F1F1F`（WCAG AA >= 4.5:1）。
- **Dark Mode**：深石墨底 `#131314`、哑光卡片 `#1E1F20`、高阶浮层 `#282A2C`、柔亮冰蓝 `#8AB4F8`、高可读浅灰文字 `#E3E3E3`。

## 3. Typography Rules
- **主界面字体**：优先无衬线人文圆润字体栈（`Google Sans / HarmonyOS Sans SC / PingFang SC / Microsoft YaHei`），标题轻盈清晰（`font-weight: 500–600`），避免全大写追踪标签。
- **数字与报文**：坐标位移、延迟毫秒、DPI 与 HEX 字节统一使用 `var(--font-mono)` 与 `font-variant-numeric: tabular-nums`。

## 4. Component Stylings
- **悬浮高斯模糊导航胶囊**：顶部导航采用 `background: var(--surface-blur)` 与 `backdrop-filter: blur(22px)`，单行胶囊几何结构，桌面端不换行。
- **Gemini 建议芯片（Preset Chips）**：圆角 `999px` 哑光药丸按钮，用于一键载入左右拉枪、压枪修正、右转 180°、办公自动化宏。
- **铣削内凹槽（Milled Recessed Wells）**：分段切换器、拖拽导入区、进度条轨道与代码输入框采用 `--surface-recessed` + `--recess-inner-shadow`，明确区分正负深度。
- **物理微动反馈**：主要按钮与芯片应用 `--ease-spring` 轻弹悬停与按压反馈。

## 5. Layout Principles
- 单栏居中宽裕留白（最大内容宽 `1120px`）承载三步新手向导，每步卡片间距 `20px`、内边距 `24px`，消除密集双栏压迫感。
- 高级编辑与硬件诊断页采用自适应双栏网格，在 `<= 960px` 自动折叠为单栏。

## 6. Depth & Elevation
- **四层物理层次**：`z-index: 0` 极浅网格与天蓝柔光背板 → 哑光发丝线卡片（`--shadow-card`）→ 铣削内凹槽（负深度）→ 顶层局部高斯模糊悬浮导航栏（`--shadow-float`）。
- **严禁液态玻璃（No Liquid Glass）**：不使用镜面高光折射、玻璃叠玻璃或过度半透明叠加。

## 7. Do's and Don'ts
- **Do**：用大白话命名按键与模式（如“侧键后退”、“按住循环，松手立刻停”）；失败时给出可执行的排查建议与一键诊断。
- **Don't**：不在新手首屏直接暴露 `CRC16`、`0xFC00`、`Usage Page` 等底层术语；不在 JS Canvas 渲染中硬编码暗色/亮色十六进制色值（统一通过 `getComputedStyle` 动态读取 CSS 变量）。

## 8. Responsive & Accessibility
- 同步在 `<head>` 初始化 `localStorage` 主题与 `prefers-color-scheme`，避免闪烁。
- 严格遵循 `@media (prefers-reduced-motion: reduce)`、原生 `<dialog>` + `closedby="any"` 与 `popover="manual"` 无障碍通知。

## 9. Agent Prompt Guide
所有前端 CSS 与 Canvas 渲染器必须直接消费 `:root` 与 `[data-theme="dark"]` 定义的 `--bg-page`、`--surface-card`、`--surface-blur`、`--surface-recessed`、`--accent-main`、`--text-main` 等语义 Token。
