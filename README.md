<img height="165" src="assets/runcat-logo.png" alt="RunCat Monitor for GNOME Shell" align="right" />

# RunCat Monitor for GNOME Shell

**RunCat Monitor** is a fork of [RunCat](https://github.com/win0err/gnome-runcat) that keeps the
running cat and adds an optional **hover status panel** with per-core CPU data, temperatures,
GPU activity and more.

Hover the cat → the panel opens; move the pointer onto the panel to read it, click any row to copy.
Turn the panel off in the settings and you get the original minimal cat back.

![RunCat hover panel](assets/hover-panel.png)

## Features

### Hover status panel

- **Per-core CPU**: usage bar, percentage and current frequency for every logical core,
  plus total load and average frequency.
- **Temperatures**: package, per-core, GPU, NVMe and Wi-Fi sensors, and fan speed (via `hwmon`).
- **GPU**: Intel iGPU activity (RC6-based) and frequency; NVIDIA dGPU utilization, clocks,
  temperature, power and VRAM via `nvidia-smi` (shown automatically when the driver is available).
- **Memory and load average**.
- **Power policy**: CPU governor, EPP, turbo state and the ACPI platform profile, read from all
  `cpufreq` policies (so mixed/HWP configurations are reported correctly).
- **Copy**: click any row to copy it to the clipboard, or use **Copy all** for a plain-text snapshot.
- **Placement**: works with a top panel or a bottom panel (dash-to-panel); the panel flips to the
  correct side of the screen automatically.
- Sampled once per second **only while the panel is open** — no background polling.

### Settings

- Show/hide the hover panel.
- Choose which sections are shown: **CPU**, **memory**, **GPU**, **other devices** (temperatures, fan).
- **Language**: Follow system / 中文 / English — applies to the panel *and* the settings window
  immediately, no session restart needed.
- All original RunCat options are kept: displaying items, invert speed, idle threshold,
  smooth speed changes, custom system monitor command.

## Requirements

GNOME Shell 46–51.

## Installation

### From source

```bash
git clone git@github.com:anone66/gnome-runcat-monitor.git
cd gnome-runcat-monitor
npm i          # one time only
make install
```

Then log out and back in, and enable **RunCat Monitor** in the Extensions app.

### Prebuilt ZIP archive

You can build the ZIP yourself — no release is required:

```bash
git clone https://github.com/anone66/gnome-runcat-monitor.git
cd gnome-runcat-monitor
npm i
make build        # -> dist/runcat-monitor@anone66.github.io.shell-extension.zip
gnome-extensions install --force dist/runcat-monitor@anone66.github.io.shell-extension.zip
```

If a [release](https://github.com/anone66/gnome-runcat-monitor/releases) has been
published, the same ZIP is attached to it.

### After installation

1. Restart GNOME Shell: log out and log in again;
2. Enable the extension: Extensions app → RunCat Monitor → On, or
   `gnome-extensions enable runcat-monitor@anone66.github.io`.

> GNOME Shell caches extension modules for the whole session, so after updating the files a
> logout/login is required for the new code to load.

## Settings and dconf keys

| Setting | Key | Default |
| --- | --- | --- |
| Show hover panel | `info-panel-enabled` | `true` |
| Language (`auto` / `zh` / `en`) | `info-language` | `auto` |
| Show CPU section | `info-show-cpu` | `true` |
| Show memory row | `info-show-memory` | `true` |
| Show GPU section | `info-show-gpu` | `true` |
| Show temperatures/fan | `info-show-other` | `true` |

Original keys (`idle-threshold`, `invert-speed`, `displaying-items`, `smooth-speed-changes`,
`custom-system-monitor-*`) are unchanged.

```bash
# example
gsettings --schemadir ~/.local/share/gnome-shell/extensions/runcat-monitor@anone66.github.io/schemas \
    set org.gnome.shell.extensions.runcat-monitor info-language en
```

## GNOME Extensions (extensions.gnome.org)

This fork is **not listed on extensions.gnome.org yet**. It uses its own UUID
(`runcat-monitor@anone66.github.io`), so it can be published as a separate extension
without touching the original RunCat page
([#2986](https://extensions.gnome.org/extension/2986/runcat/)).

See [docs/PUBLISHING.md](docs/PUBLISHING.md) for the release and submission steps.

## A note on translations

Runtime language switching is implemented with a small built-in message table
(`src/i18n.ts`) for Chinese and English. GNOME Shell's gettext domain cannot switch languages
inside a running session, so the panel and preferences do not use `po/` catalogs. The `po/`
catalogs still cover the remaining gettext strings (the panel menu).

## Development

```bash
npm i
npm test              # eslint + typecheck
npm run build         # compile TypeScript to .build/
make build            # package dist/runcat-monitor@anone66.github.io.shell-extension.zip
make install          # build + install into ~/.local/share/gnome-shell/extensions
```

The panel data sources live in `src/dataProviders/` (`system.ts`, `gpu.ts`), the UI in
`src/systemPopup.ts`, and the hover/lifecycle logic in `src/indicator.ts`.

## Credits & License

This project is licensed under the GNU General Public License v3.0 (GPL-3.0).

- Based on [gnome-runcat](https://github.com/win0err/gnome-runcat) by Sergei Kolesnikov (win0err).
- Original concept and cat animation assets credit to Takuto Nakamura (macOS RunCat).

---

## 中文说明

**RunCat Monitor** 是 [RunCat](https://github.com/win0err/gnome-runcat) 的衍生版本：保留跑动的小猫，
并新增一个可选的**悬浮状态面板**。

- 鼠标停在猫上约 0.2 秒弹出面板，移到面板上不会消失；离开两者后自动收起。
- 面板内容：各逻辑核心的使用率与实时频率、封装/核心/显卡/硬盘/无线温度、风扇转速、
  内存、负载均值、电源策略（governor / EPP / 睿频 / ACPI 平台模式），以及核显活跃度/频率
  （检测到 NVIDIA 驱动时也会显示独显信息）。
- 点击任意一行即可复制该行内容，或点「复制全部」复制整份纯文本快照。
- 设置中可以：开关悬浮面板、选择展示 CPU / 内存 / 显卡 / 其他设备、切换 **跟随系统 / 中文 / English**
  （面板和设置界面都会立刻切换）。
- 兼容顶部面板和底部面板（dash-to-panel）；只会在面板打开时每秒采样一次。

本分支使用独立 UUID（`runcat-monitor@anone66.github.io`），可以和原版 RunCat 并存；
安装后需要注销并重新登录 GNOME 会话，扩展代码才会重新加载。
