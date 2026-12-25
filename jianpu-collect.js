/**
 * jianpu-collect.js — 通过 MuseScore 4 插件 API 遍历活乐谱，产出 jianpu-convert.js 的中间模型
 *
 * 依赖 QML 环境中的全局对象（curScore、Accidental 枚举等），由 jianpu-export.qml 调用：
 *   var model = COL.collect(curScore, { Accidental: Accidental })
 *
 * 使用到的 API（MuseScore 4 / engraving apiv1）：
 *   curScore.newCursor() / nstaves / ntracks / parts / metaTag()
 *   cursor.track / rewind() / segment / element / measure / keySignature / tempo / next()
 *   chord.notes[].pitch / accidentalType / tieForward / tieBack
 *   chordRest.duration / globalDuration / tuplet（Tuplet.actualNotes / normalNotes）
 *   measure.number / ticks / timesigNominal
 *   FileIO / MsProcess 由 QML 层处理，本文件不涉及
 */

/* global Accidental */

// AccidentalType 枚举的数值兜底表（与 engraving/dom/accidental.h 顺序一致）
// NONE=0, FLAT=1, NATURAL=2, SHARP=3, SHARP2=4, FLAT2=5, ...
var ACCIDENTAL_NUM_FALLBACK = {
	0: '', 1: 'flat', 2: 'natural', 3: 'sharp', 4: 'doubleSharp', 5: 'doubleFlat'
}

/**
 * @param {object} curScore MuseScore API 的当前乐谱
 * @param {object} api { Accidental } QML 枚举（可省略，使用数值兜底）
 * @returns {object} jianpu-convert.js 的输入模型
 */
function collect(curScore, api) {
	api = api || {}
	var warnings = []

	var nstaves = curScore.nstaves
	var ntracks = curScore.ntracks || (nstaves * 4)

	// --- 元信息 ---
	var model = {
		title: safeMetaTag(curScore, 'workTitle'),
		subtitle: safeMetaTag(curScore, 'subtitle'),
		composer: safeMetaTag(curScore, 'composer'),
		lyricist: safeMetaTag(curScore, 'lyricist'),
		arranger: safeMetaTag(curScore, 'arranger'),
		qpm: 0,
		concertKey: 0,
		sigN: 4,
		sigD: 4,
		staves: []
	}
	for (var s = 0; s < nstaves; s++) {
		model.staves.push({ name: '', measureBeats: 4, voices: [] })
	}

	// --- 声部名称（来自 Part） ---
	try {
		var parts = curScore.parts
		for (var pi = 0; pi < parts.length; pi++) {
			var part = parts[pi]
			var startStaff = Math.floor((part.startTrack || 0) / 4)
			var endStaff = Math.floor(Math.max(0, (part.endTrack || 4) - 1) / 4)
			var nm = part.partName || part.longName || ''
			var count = endStaff - startStaff + 1
			for (var st = startStaff; st <= endStaff && st < nstaves; st++) {
				model.staves[st].name = (count > 1 && nm) ? (nm + ' ' + (st - startStaff + 1)) : nm
			}
		}
	} catch (e) { /* 名称获取失败不影响转换 */ }

	// --- 遍历 ---
	var cursor = curScore.newCursor()
	var metaTaken = false
	var measureBeatsTaken = false

	for (var track = 0; track < ntracks; track++) {
		var staffIdx = Math.floor(track / 4)
		cursor.track = track
		cursor.rewind(0)

		var voiceMeasures = []       // 本声部：小节的数组
		var curMeasureEvents = null
		var lastMeasureKey = null
		var mergeTarget = null       // 延音链的合并目标（跨小节有效）
		var guard = 0

		while (cursor.segment && guard++ < 200000) {
			var m = cursor.measure
			var mKey = measureKeyOf(m)

			// 小节边界
			if (mKey !== lastMeasureKey) {
				if (m && !measureBeatsTaken && staffIdx === 0) {
					var ts = readTimesig(m)
					if (ts) { model.sigN = ts.n; model.sigD = ts.d }
					var mb = measureBeatsOf(m, model.sigN, model.sigD)
					if (mb > 0) {
						model.staves[staffIdx].measureBeats = mb
						measureBeatsTaken = true
					}
				}
				if (!metaTaken) {
					// 调号与拍速在第一个 segment 处读取
					if (typeof cursor.keySignature === 'number') model.concertKey = cursor.keySignature
					if (typeof cursor.tempo === 'number' && cursor.tempo > 0) model.qpm = Math.round(cursor.tempo)
					metaTaken = true
				}
				lastMeasureKey = mKey
				curMeasureEvents = []
				voiceMeasures.push(curMeasureEvents)
				// 跨小节的延音不合并（保持各小节时值正确），与本工具网页版行为一致
				mergeTarget = null
			}

			var el = cursor.element
			if (el) {
				var ev = readEvent(el, api)
				if (ev) {
					// 延音线合并（仅同一小节的相邻音）：tieBack 承接前音时值
					if (ev.tieBack && mergeTarget && !ev.isRest && !mergeTarget.isRest) {
						mergeTarget.beats += ev.beats
					} else {
						curMeasureEvents.push(ev)
						mergeTarget = ev
					}
					if (!ev.tieForward) mergeTarget = null
				}
			}

			if (!cursor.next()) break
		}

		model.staves[staffIdx].voices.push(voiceMeasures)
	}

	// 计算每个事件的 startBeats（声部内按实际时值累加；跨小节重新计）
	for (var si2 = 0; si2 < model.staves.length; si2++) {
		var staff2 = model.staves[si2]
		for (var vi2 = 0; vi2 < staff2.voices.length; vi2++) {
			var measures2 = staff2.voices[vi2]
			for (var mi2 = 0; mi2 < measures2.length; mi2++) {
				var pos = 0
				var evs = measures2[mi2]
				for (var ei2 = 0; ei2 < evs.length; ei2++) {
					evs[ei2].startBeats = pos
					pos += evs[ei2].beats
				}
			}
		}
	}

	model.warnings = warnings
	return model
}

// ---------------------------------------------------------------------------
// 事件读取

/** 从 ChordRest/Chord/Rest 元素读取事件；返回 null 表示跳过 */
function readEvent(el, api) {
	// 连音符比例
	var ratio = 0
	var tupletEl = el.tuplet
	if (tupletEl && tupletEl.normalNotes > 0) {
		ratio = (tupletEl.actualNotes || 1) / tupletEl.normalNotes
	}

	// 时值：duration 为记谱值（以全音符为单位的分数），globalDuration 计入连音折算
	var beatsNotated = fractionToBeats(el.duration)
	var beatsActual = fractionToBeats(el.globalDuration)
	if (beatsActual <= 0) beatsActual = beatsNotated / (ratio > 1 ? ratio : 1)
	if (beatsNotated <= 0) return null

	var isRest = !el.notes || el.notes.length === 0
	var ev = {
		isRest: isRest,
		beats: beatsActual,
		beatsNotated: beatsNotated,
		tupletRatio: ratio,
		tieForward: false,
		tieBack: false
	}

	if (!isRest) {
		// 取最高音
		var notes = el.notes
		var top = notes[0]
		for (var i = 1; i < notes.length; i++) {
			if (notes[i].pitch > top.pitch) top = notes[i]
		}
		ev.pitch = top.pitch
		ev.acc = accidentalOf(top.accidentalType, api.Accidental)
		ev.tieForward = !!top.tieForward
		ev.tieBack = !!top.tieBack
	} else {
		ev.pitch = 0
	}
	return ev
}

/** Fraction（以全音符为单位）→ 以四分音符为 1 的拍数 */
function fractionToBeats(f) {
	if (!f || typeof f.numerator !== 'number' || !f.denominator) return 0
	return 4 * f.numerator / f.denominator
}

/** AccidentalType → 记号字符串 */
function accidentalOf(accidentalType, AccidentalEnum) {
	if (AccidentalEnum) {
		if (accidentalType === AccidentalEnum.SHARP) return 'sharp'
		if (accidentalType === AccidentalEnum.FLAT) return 'flat'
		if (accidentalType === AccidentalEnum.NATURAL) return 'natural'
		if (accidentalType === AccidentalEnum.SHARP2 || accidentalType === AccidentalEnum.SHARP_SHARP) return 'doubleSharp'
		if (accidentalType === AccidentalEnum.FLAT2) return 'doubleFlat'
		if (accidentalType === AccidentalEnum.NONE || accidentalType === AccidentalEnum.NO_ACCIDENTAL) return ''
		return ''
	}
	var v = ACCIDENTAL_NUM_FALLBACK[accidentalType]
	return v === undefined ? '' : v
}

// ---------------------------------------------------------------------------
// 小节 / 拍号辅助

/** 小节的稳定标识（用于检测小节边界） */
function measureKeyOf(m) {
	if (!m) return null
	if (typeof m.number === 'number' && m.number > 0) return 'n' + m.number
	if (m.tick && typeof m.tick.str === 'string') return 't' + m.tick.str
	if (m.ticks && typeof m.ticks.str === 'string') return 'k' + m.ticks.str
	return null
}

/**
 * 读取拍号：优先 timesigNominal（书面拍号），失败时从小节长度推断。
 * @returns {{n: number, d: number}|null}
 */
function readTimesig(m) {
	var VALID_D = { 1: 1, 2: 1, 4: 1, 8: 1, 16: 1, 32: 1 }
	function sanitize(n, d) {
		if (!(n >= 1 && n <= 32) || !VALID_D[d]) return null
		if (d === 1) return { n: 4, d: 4 } // 整小节 → 默认 4/4（可能与 2/2 混淆）
		return { n: n, d: d }
	}
	// timesigNominal 可能是 Fraction 包装对象
	var ts = m.timesigNominal
	if (ts && typeof ts.numerator === 'number' && ts.denominator) {
		var r = sanitize(ts.numerator, ts.denominator)
		if (r) return r
	}
	// 兜底：小节长度（全音符分数）F = N/D 拍号
	var t = m.ticks || m.tick
	if (t && typeof t.numerator === 'number' && t.denominator) {
		var r2 = sanitize(t.numerator, t.denominator)
		if (r2) return r2
	}
	return null
}

/** 小节拍数（以四分音符计） */
function measureBeatsOf(m, sigN, sigD) {
	var t = m.ticks || m.tick
	var b = fractionToBeats(t)
	if (b > 0) return b
	return sigN * (4 / sigD)
}

function safeMetaTag(curScore, tag) {
	try {
		var v = curScore.metaTag(tag)
		return (typeof v === 'string') ? v.trim() : ''
	} catch (e) { return '' }
}

// Node 测试导出（QML 中忽略）
if (typeof module !== 'undefined' && module.exports) {
	module.exports = { collect: collect, readEvent: readEvent, readTimesig: readTimesig }
}