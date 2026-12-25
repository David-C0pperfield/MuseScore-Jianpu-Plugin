/*
 * jianpu-export.qml — MuseScore 4 插件：导出简谱（Sparks NMN）文本
 *
 * 功能：遍历当前乐谱，生成简谱文本（Sparks NMN 格式），
 *       可复制到剪贴板或导出为文件。
 * 生成文本可直接粘贴到 MuseScore-Jianpu-Translator 网页中渲染为简谱。
 *
 * 安装：将本目录下的 .qml 与两个 .js 文件一起放入
 *       ~/Documents/MuseScore4/Plugins/ （或 设置→文件夹 中配置的插件目录），
 *       在 扩展管理/首选项 中启用后，从 插件 菜单运行。
 */

// 注意：不要在此文件中声明/使用名为 FileDialog 的类型！
// MuseScore 扩展上下文会注入自己的 muse::extensions::apiv1::FileDialog，
// 遮蔽 Qt 模块的同名类型（且其 API 与 Qt 的不兼容，属性随版本变化）。
// 因此本插件不使用原生保存对话框，而是直接写入 MuseScore 数据目录（FileIO 白名单内）。
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import MuseScore 3.0
import FileIO 3.0
import "jianpu-convert.js" as JC
import "jianpu-collect.js" as COL

MuseScore {
    id: root
    menuPath: "Plugins.导出简谱文本"
    title: "导出简谱文本"
    description: "将当前乐谱导出为简谱（Sparks NMN）文本：复制到剪贴板或保存为文件"
    categoryCode: "composing-arranging-tools"
    version: "1.0"
    pluginType: "dialog"
    requiresScore: true
    width: 520
    height: 440

    FileIO { id: fileIO }

    property string nmnText: ""

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 10
        spacing: 8

        Label {
            text: "简谱导出（Sparks NMN）"
            font.pixelSize: 16
            font.bold: true
        }

        TextArea {
            id: preview
            Layout.fillWidth: true
            Layout.fillHeight: true
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.NoWrap
            text: root.nmnText
            font.family: "Menlo"
            font.pixelSize: 11
        }

        RowLayout {
            spacing: 8
            Button {
                text: "重新转换"
                onClicked: root.doConvert()
            }
            Button {
                text: "复制到剪贴板"
                onClicked: root.doCopy()
            }
            Button {
                text: "导出到文件"
                onClicked: root.doExportFile()
            }
            Button {
                text: "打开导出文件夹"
                onClicked: root.doRevealLast()
            }
            Item { Layout.fillWidth: true }
        }

        Label {
            id: statusLabel
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: "尚未转换"
            color: root.hasError ? "#c0392b" : "#444444"
        }
    }

    property bool hasError: false
    property string lastExportPath: ""

    // -----------------------------------------------------------------------
    // 转换

    function doConvert() {
        hasError = false
        try {
            var model = COL.collect(curScore, { Accidental: Accidental })
            var result = JC.buildNMN(model)
            nmnText = result.code
            if (result.warnings.length > 0) {
                statusLabel.text = "转换完成，有警告：\n· " + result.warnings.join("\n· ")
            } else {
                statusLabel.text = "转换完成。可复制到剪贴板，或导出为文件后在 MuseScore-Jianpu-Translator 网页中渲染。"
            }
        } catch (e) {
            hasError = true
            nmnText = ""
            statusLabel.text = "转换失败：" + e
            MuseScore.log("jianpu-export 错误: " + e)
        }
    }

    // -----------------------------------------------------------------------
    // 剪贴板（通过系统命令：macOS pbcopy / Windows clip / Linux xclip）

    function doCopy() {
        if (!nmnText) doConvert()
        if (!nmnText) return
        try {
            var os = Qt.platform.os
            var prog, args = []
            if (os === "osx") {
                prog = "pbcopy"
            } else if (os === "windows") {
                prog = "clip"
            } else {
                prog = "xclip"
                args = ["-selection", "clipboard"]
            }
            var p = MuseScore.newQProcess()
            if (p.startWithArgs) p.startWithArgs(prog, args)
            else p.start(prog)
            p.write(nmnText)
            p.closeWriteChannel()
            p.waitForFinished(5000)
            hasError = false
            statusLabel.text = "已复制到剪贴板（" + nmnText.length + " 字符）。"
        } catch (e) {
            hasError = true
            statusLabel.text = "复制失败：" + e + "（可手动全选预览框文本复制）"
        }
    }

    // -----------------------------------------------------------------------
    // 文件导出
    // FileIO 只允许写 MuseScore 数据目录等白名单路径，故直接写入候选目录，
    // 不经过保存对话框（MuseScore 扩展上下文注入的 FileDialog 类型 API 不明且不稳定）。

    function exportFileName() {
        var base = "score"
        try {
            var t = curScore.metaTag("workTitle")
            if (typeof t === "string" && t.trim()) {
                base = t.replace(/[\\/:*?"<>|]/g, "_").trim().substring(0, 60)
            }
        } catch (e) { /* 用默认名 */ }
        return base + "-jianpu.nmn.txt"
    }

    function doExportFile() {
        if (!nmnText) doConvert()
        if (!nmnText) return
        var name = exportFileName()
        var home = ""
        try { home = fileIO.homePath() } catch (e) { home = "" }
        var bases = []
        if (home) {
            bases.push(home + "/Documents/MuseScore4")   // macOS / Windows 的 MuseScore 数据目录
            bases.push(home + "/.config/MuseScore4")     // Linux
        }
        bases.push(fileIO.tempPath())                     // 兜底：临时目录（一定可写）
        for (var i = 0; i < bases.length; i++) {
            var path = bases[i] + "/" + name
            fileIO.source = path
            if (fileIO.write(nmnText)) {
                hasError = false
                lastExportPath = path
                statusLabel.text = "已导出：" + path + "\n可粘贴到 MuseScore-Jianpu-Translator 网页渲染，或点“打开导出文件夹”。"
                return
            }
        }
        hasError = true
        statusLabel.text = "导出失败：没有可写的目录"
    }

    /** 在系统文件管理器中打开/选中最近导出的文件 */
    function doRevealLast() {
        if (!lastExportPath) {
            statusLabel.text = "还没有导出过文件"
            return
        }
        try {
            var p = MuseScore.newQProcess()
            var os = Qt.platform.os
            if (os === "osx") {
                if (p.startWithArgs) p.startWithArgs("open", ["-R", lastExportPath])
                else p.start("open -R \"" + lastExportPath + "\"")
            } else if (os === "windows") {
                if (p.startWithArgs) p.startWithArgs("explorer", ["/select," + lastExportPath])
                else p.start("explorer /select,\"" + lastExportPath + "\"")
            } else {
                var dir = lastExportPath.substring(0, lastExportPath.lastIndexOf('/'))
                if (p.startWithArgs) p.startWithArgs("xdg-open", [dir])
                else p.start("xdg-open \"" + dir + "\"")
            }
        } catch (e) {
            statusLabel.text = "打开文件夹失败：" + e + "（路径：" + lastExportPath + "）"
        }
    }

    onRun: {
        doConvert()
    }
}