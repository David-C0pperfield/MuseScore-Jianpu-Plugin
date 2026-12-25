# MuseScore Jianpu Plugin

MuseScore 4 插件：将当前乐谱导出为**简谱文本**（[Sparks NMN](https://github.com/yezhiyi9670/sparks-notation-1) 格式），支持**复制到剪贴板**或**保存为文件**。

导出的文本可粘贴到配套的 [MuseScore-Jianpu-Translator](../MuseScore-Jianpu-Translator) 网页中渲染为完整简谱。

```
P: 1=C 4/4 qpm=120
---
N["Piano 1"]: 1 2 3 4 | T(567) 1e - 0 | 1 - 0 - |||
N["Piano 2"]: 5dd - - - |||
```

## 安装

1. 把以下三个文件放入 MuseScore 插件目录（**设置 → 文件夹** 中可查看/修改，macOS 默认为 `~/Documents/MuseScore4/Plugins/`）：
   - `jianpu-export.qml`
   - `jianpu-convert.js`
   - `jianpu-collect.js`
2. 打开 MuseScore 4，在 **扩展管理**（或 首选项 → 扩展）中启用「导出简谱文本」
3. 打开任意乐谱，菜单 **插件 → 导出简谱文本**

## 使用

- 插件打开时自动转换当前乐谱，预览框中显示 NMN 文本
- **复制到剪贴板**：通过系统命令写入剪贴板（macOS `pbcopy` / Windows `clip` / Linux `xclip`）
- **导出到文件**：直接写入 MuseScore 数据目录（macOS/Windows 为 `~/Documents/MuseScore4/`，Linux 为 `~/.config/MuseScore4/`，都不可写时兜底到临时目录），文件名 `<曲名>-jianpu.nmn.txt`；**打开导出文件夹** 按钮可在访达/资源管理器中定位该文件
- 修改乐谱后点 **重新转换** 刷新

> 为什么不用原生保存对话框？MuseScore 4.7 的扩展上下文会注入自己的 `FileDialog` 类型（`muse::extensions::apiv1::FileDialog`），遮蔽 Qt 模块的同名类型，且该 API 未公开文档、属性随版本变化（实测无 `fileMode`/`nameFilters`）。为保证插件稳定加载，本插件不依赖任何对话框模块。

## 转换规则

与网页版转换器一致（详见其 README）：

- 调号 → `P: 1=X`（首调记谱，Do 锚定在中央 C 所在八度）
- 和弦 → 取最高音（简谱为单旋律线）
- 一小节多声部 → 取事件最密的声部；多谱表（如钢琴大谱表）→ 每谱表一行 `N["名称"]:`
- 三连音 → `T(...)`；延音线（同小节内）合并时值；符杠按拍位分组
- 拍号优先读 `timesigNominal`；无调号乐谱按 C 调记谱，临时变音记号逐一保留
- 8va、反复跳越记号、力度、歌词等暂不转换

## 开发

```bash
node tests/convert.test.cjs   # NMN 生成逻辑单元测试
node tests/collect.test.cjs   # API 遍历逻辑测试（mock MuseScore API）
```

文件结构：

| 文件 | 职责 |
| - | - |
| `jianpu-export.qml` | 插件入口：对话框 UI、剪贴板/文件导出编排 |
| `jianpu-collect.js` | 通过 MuseScore 4 插件 API 遍历活乐谱 → 中间模型 |
| `jianpu-convert.js` | 纯函数：中间模型 → Sparks NMN 文本（无 MuseScore/DOM 依赖） |

### 依赖的 MuseScore API（4.x）

- 乐谱遍历：`curScore.newCursor()`、`cursor.track/segment/element/measure/keySignature/tempo`
- 元素：`chord.notes[].pitch/accidentalType/tieForward/tieBack`、`chordRest.duration/globalDuration/tuplet`
- 小节：`measure.number/ticks/timesigNominal`
- 文件：`FileIO 3.0`（只允许写 MuseScore 数据目录等白名单路径：`isPathWriteable`）、`MuseScore.newQProcess()`（MsProcess，用于剪贴板与打开文件夹）
- **Qt 模块导入必须不带版本号**（Qt6）：`import QtQuick.Dialogs 1.3` 会报 "version 1.3 is not installed"
- **不要在插件 QML 中使用 `FileDialog` 这个名字**：MuseScore 扩展上下文注入了同名的 `muse::extensions::apiv1::FileDialog`，会遮蔽 Qt 模块的同名类型（QML 中后导入/上下文注入的类型优先），导致属性对不上的加载错误

### 已知限制

- 需要 MuseScore 4.x（Qt6）；Linux 剪贴板依赖 `xclip`（Wayland 下可改用 `wl-copy`，见 `jianpu-export.qml` 的 `doCopy`）
- `timesigNominal` 若被约化（如 6/8 → 3/4、2/2 → 1/1），拍号显示可能不精确
- 跨小节延音不合并（保持各小节时值正确），与网页版行为一致

## 致谢 / Acknowledgement

感谢 立花宏（Hiroshi Tachibana）长期维护的 [Jianpu Numbered Notation](https://musescore.org/en/project/jianpu-numbered-notation-ms-2-46) 插件——MuseScore 上出现最早的简谱插件之一，为本项目提供了参考与启发（本项目为其独立实现，未使用其代码）。

Special thanks to Hiroshi Tachibana for the long-maintained [Jianpu Numbered Notation](https://musescore.org/en/project/jianpu-numbered-notation-ms-2-46) plugin — one of the earliest jianpu plugins for MuseScore, which served as a reference and inspiration for this project (this plugin is an independent implementation and uses no code from it).

## 许可证 / License

[MIT](LICENSE) © 2026 David-C0pperfield

本插件是独立作品，仅调用 MuseScore 公开的插件 API，不包含 MuseScore 本体代码。依据 [FSF 的 GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins)，只通过简单 API 通信的主程序与插件属于不同程序，因此本插件不构成 MuseScore（GPL）的衍生作品，可独立选择许可证。
注意：若将本插件提交到 MuseScore 官方代码仓库，按 [MuseScore 许可政策](https://musescore.org/en/about/musescore-license-policy)，入库的第三方代码须为 GPL 或 GPL 兼容许可证。

This plugin is a standalone work that only uses MuseScore's public plugin API and contains no MuseScore code. Per the [FSF GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#GPLPlugins), a main program and plugins that communicate through a simple API are separate programs, so this plugin is not a derivative work of MuseScore (GPL) and may be licensed independently.
Note: if this plugin is ever submitted to MuseScore's official code repository, [MuseScore's license policy](https://musescore.org/en/about/musescore-license-policy) requires third-party code checked in there to be under GPL or a GPL-compatible license.