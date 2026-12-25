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
- **导出到文件…**：选择保存位置。由于 MuseScore 插件的 FileIO 只允许写 MuseScore 数据目录等受限路径，插件会先写临时文件再用系统命令移动到目标位置；若移动失败则保留临时文件并提示路径
- 修改乐谱后点 **重新转换** 刷新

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
- 文件：`FileIO 3.0`（读/写受限目录）、`MuseScore.newQProcess()`（MsProcess，用于剪贴板与跨目录移动文件）
- 文件对话框：`Qt.labs.platform`（Qt6 无版本号导入）。注意：MuseScore 4 的 QML 引擎**不接受** `QtQuick.Dialogs 1.3` 这类带版本号的 Qt5 风格导入，且其引擎未注册 `QtQuick.Dialogs`（MuseScore 自身 QML 只用 `Qt.labs.platform`）；所有 Qt 模块导入均须不带版本号。另外此构建的 FileDialog 不暴露 `nameFilters`/`defaultSuffix`（QFileDialogOptions 扩展属性未附加），只能使用 `fileMode`/`file`/`title`/`accepted`

### 已知限制

- 需要 MuseScore 4.x（Qt6）；Linux 剪贴板依赖 `xclip`（Wayland 下可改用 `wl-copy`，见 `jianpu-export.qml` 的 `doCopy`）
- `timesigNominal` 若被约化（如 6/8 → 3/4、2/2 → 1/1），拍号显示可能不精确
- 跨小节延音不合并（保持各小节时值正确），与网页版行为一致