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

import QtQuick 2.15
import QtQuick.Controls 2.15
import QtQuick.Dialogs 1.3
import QtQuick.Layouts 1.15
import MuseScore 3.0
import FileIO 3.0
import "jianpu-convert.js" as JC
import "jianpu-collect.js" as COL

MuseScore {
    id: root
    menuPath: "Plugins.导出简谱文本"
    description: "将当前乐谱导出为简谱（Sparks NMN）文本：复制到剪贴板或保存为文件"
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
            font.family: "Menlo, Consolas, monospace"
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
                text: "导出到文件…"
                onClicked: root.doOpenSaveDialog()
            }
            Item { Layout.fillWidth: true }
        }

        Label {
            id: statusLabel
            Layout.fillWidth: true
            wrapMode: Label.Wrap
            text: "尚未转换"
            color: root.hasError ? "#c0392b" : "#444444"
        }
    }

    property bool hasError: false

    FileDialog {
        id: saveDialog
        title: "导出简谱文本"
        selectExisting: false
        selectMultiple: false
        nameFilters: ["简谱文本 (*.nmn.txt)", "文本文件 (*.txt)"]
        onAccepted: root.doExport(String(fileUrl))
    }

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
    // FileIO 只允许写 MuseScore 数据目录等受限路径；
    // 因此先尝试直接写，被拦截时退回“写临时文件 + 系统命令移动”。

    function doOpenSaveDialog() {
        if (!nmnText) doConvert()
        if (!nmnText) return
        try {
            var base = (model_title_safely()) || "jianpu"
            saveDialog.name = base + ".nmn.txt"
        } catch (e) { /* 默认文件名失败不影响 */ }
        saveDialog.open()
    }

    function model_title_safely() {
        try {
            var t = curScore.metaTag("workTitle")
            if (typeof t !== "string") return ""
            return t.replace(/[\\/:*?"<>|]/g, "_").trim()
        } catch (e) { return "" }
    }

    function doExport(urlStr) {
        if (!nmnText) doConvert()
        if (!nmnText) return
        var path = urlToLocalPath(urlStr)
        if (!path) {
            hasError = true
            statusLabel.text = "无法解析保存路径"
            return
        }
        // 1) 直接写（若目标在 MuseScore 允许的目录内则成功）
        fileIO.source = path
        if (fileIO.write(nmnText)) {
            hasError = false
            statusLabel.text = "已导出：" + path
            return
        }
        // 2) 退回：写临时文件，再用系统命令移动到目标位置
        var tmp = fileIO.tempPath() + "/jianpu-export.nmn.txt"
        fileIO.source = tmp
        if (!fileIO.write(nmnText)) {
            hasError = true
            statusLabel.text = "导出失败：无法写入文件"
            return
        }
        try {
            var p = MuseScore.newQProcess()
            var os = Qt.platform.os
            if (os === "windows") {
                if (p.startWithArgs) p.startWithArgs("cmd", ["/c", "move", "/Y", tmp, path])
                else p.start("move /Y \"" + tmp + "\" \"" + path + "\"")
            } else {
                if (p.startWithArgs) p.startWithArgs("mv", ["-f", tmp, path])
                else p.start("mv -f \"" + tmp + "\" \"" + path + "\"")
            }
            p.waitForFinished(10000)
        } catch (e) { /* 下方统一验证结果 */ }

        fileIO.source = path
        if (fileIO.exists()) {
            hasError = false
            statusLabel.text = "已导出：" + path
        } else {
            hasError = true
            statusLabel.text = "导出失败（文本已暂存在 " + tmp + "）"
        }
    }

    /** file:// URL → 本地路径 */
    function urlToLocalPath(urlStr) {
        var s = urlStr
        if (s.indexOf("file:") !== 0) return s
        var p = decodeURIComponent(s.replace(/^file:\/\//, ""))
        // Windows: /C:/foo → C:/foo
        if (/^[a-zA-Z]:[\/]/.test(p)) p = p.substring(1)
        return p
    }

    onRun: {
        doConvert()
    }
}