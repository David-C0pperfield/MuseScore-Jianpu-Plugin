/**
 * jianpu-convert.js — 纯函数：中间乐谱模型 → Sparks NMN 简谱文本
 *
 * 不依赖 MuseScore API 与 DOM，可在 Node 中单元测试。
 * NMN 语法参考：https://github.com/yezhiyi9670/sparks-notation-1
 *
 * 输入模型（由 jianpu-collect.js 或任何提取器产生）：
 * {
 *   title, subtitle, composer, lyricist, arranger,   // 字符串，可空
 *   qpm,            // 数字，0 表示无
 *   concertKey,     // 整数，调号升降数（五度圈，-7..7；每个升号 +7 半音）
 *   sigN, sigD,     // 拍号分子/分母
 *   staves: [{
 *     name: 'Piano 1',
 *     measureBeats: 4,               // 每小节拍数（以四分音符计）
 *     voices: [                        // 每声部一个小节数组
 *       [                               // 一个小节 = 事件数组
 *         {
 *           startBeats: 0,             // 小节内起始位置（拍）
 *           beats: 1,                  // 实际时值（拍，含附点与连音折算）
 *           pitch: 60,                 // MIDI 音高（休止符可忽略）
 *           acc: '',                   // '' | 'sharp' | 'flat' | 'natural' | 'doubleSharp' | 'doubleFlat'
 *           tupletRatio: 0,            // >1 表示连音符内（actual/normal），0 表示不在
 *           isRest: false
 *         }, ...
 *       ], ...
 *     ]
 *   }]
 * }
 *
 * 输出：{ code: string, warnings: string[] }
 */

// ---------------------------------------------------------------------------
// 常量表

var KEY_NAMES = {
	'-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F',
	'0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#'
}

// 音级（0-11）→ 调名（用于超出 -7..7 范围的异常调号）
var PC_TO_KEY_NAME = {
	0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'F#',
	8: 'Eb', 9: 'Ab', 10: 'Bb', 11: 'C'
}

// 大调音阶各音级相对主音的半音数
var SCALE_SEMITONES = [0, 2, 4, 5, 7, 9, 11]

// ---------------------------------------------------------------------------
// 音高 → 简谱 token

/**
 * 将 MIDI 音高转为简谱 token。
 * 主音（Do）固定落在中央 C 所在八度（C4–B4）内，符合简谱惯例。
 * @param {number} pitch MIDI 音高
 * @param {number} tonicPc 主音音级（0=C, 1=C#, ..., 11=B）
 * @param {string} acc 升降记号：'' | 'sharp' | 'flat' | 'natural' | 'doubleSharp' | 'doubleFlat'
 */
function pitchToToken(pitch, tonicPc, acc) {
	// 主音参考点：取 C4..B4 范围内与主音同音级的音
	var refTonic = 60 + ((((tonicPc % 12) + 12) % 12))
	var rel = pitch - refTonic
	// 八度带：简谱中一个数字八度带覆盖 [12k, 12k+11]，升降音也在本带内
	var k = Math.floor(rel / 12)
	var base = rel - 12 * k

	var prefix = accidentalPrefix(acc)
	var naturalIdx = SCALE_SEMITONES.indexOf(base)
	var degIdx

	if (naturalIdx >= 0) {
		degIdx = naturalIdx
	} else {
		// 变化音：降音 = 将 base+1 对应的音级降低；升音 = 将 base-1 对应的音级升高
		var flatIdx = SCALE_SEMITONES.indexOf(base + 1)
		var sharpIdx = SCALE_SEMITONES.indexOf(base - 1)
		if (prefix === '#' || prefix === '##') {
			degIdx = sharpIdx >= 0 ? sharpIdx : flatIdx
		} else if (prefix === 'b' || prefix === 'bb') {
			degIdx = flatIdx >= 0 ? flatIdx : sharpIdx
		} else if (base === 1 || base === 6) {
			// 无明确记号时的惯例：C#、F# 记作升音
			if (sharpIdx >= 0) { degIdx = sharpIdx; prefix = '#' }
			else { degIdx = flatIdx; prefix = 'b' }
		} else {
			if (flatIdx >= 0) { degIdx = flatIdx; prefix = 'b' }
			else { degIdx = sharpIdx; prefix = '#' }
		}
	}
	if (degIdx < 0) degIdx = 0 // 极端情况（微分音等）兜底

	var number = String(degIdx + 1)
	var octave = ''
	if (k > 0) octave = repeatChar('e', k)
	else if (k < 0) octave = repeatChar('d', -k)
	return prefix + number + octave
}

function accidentalPrefix(acc) {
	switch (acc) {
		case 'sharp': return '#'
		case 'flat': return 'b'
		case 'natural': return '='
		case 'doubleSharp': return '##'
		case 'doubleFlat': return 'bb'
		default: return ''
	}
}

function repeatChar(ch, n) {
	var s = ''
	for (var i = 0; i < n; i++) s += ch
	return s
}

// ---------------------------------------------------------------------------
// token 输出

/** 附点的时值加成：0.5 + 0.25 + ... */
function dotBonus(dots) {
	var sum = 0, unit = 0.5
	for (var i = 0; i < dots; i++) { sum += unit; unit /= 2 }
	return sum
}

/** 拍数值 → 减时线括号层数：层数 d 对应音值 0.5^d（0.5→1 层，0.25→2 层……） */
function beamDepth(beats) {
	var d = 1
	while (d < 5 && Math.pow(0.5, d) > beats + 1e-6) d++
	return d
}

/**
 * 生成一拍以上的音符/休止符 token 序列：
 * 先选择合适的附点数（优先让余数落在整拍上），再用 `-`（可带附点）补足余下拍数。
 * 例：1 拍→`1`；2 拍→`1 -`；1.5 拍→`1.`；3 拍→`1 - -`；3.5 拍→`1. - -`；4 拍→`1 - - -`
 */
function emitLongToken(out, token, beats) {
	// 理论最大附点数（dotBonus 收敛于 1，必须设上限避免死循环）
	var maxD = 0
	while (maxD < 4 && 1 + dotBonus(maxD + 1) <= beats + 1e-6) maxD++
	// 优先选择让余数为整拍的附点数（更接近常规记谱）
	var d = maxD
	for (var k = 0; k <= maxD; k++) {
		var r = beats - 1 - dotBonus(k)
		if (r > -1e-6 && Math.abs(r - Math.round(r)) < 1e-6) { d = k; break }
	}
	out.push(token + repeatChar('.', d))
	var remain = beats - 1 - dotBonus(d)
	// 延音线：优先整拍 `-`；余下恰好 1.5/1.75 拍时用带附点的延音线
	while (remain > 1e-6) {
		if (Math.abs(remain - 1.75) < 1e-6) { out.push('-..'); remain -= 1.75 }
		else if (Math.abs(remain - 1.5) < 1e-6) { out.push('-.'); remain -= 1.5 }
		else { out.push('-'); remain -= 1 }
	}
}

/**
 * 将一小节的 token 项（{token, beats, tuplet}）转换为 NMN 小节文本。
 * tuplet：连音符组对象（{ratio} 或 null），同组连续项合并为 T(...)。
 */
function renderMeasure(items) {
	var out = []
	var pos = 0 // 当前小节内位置（拍）

	var i = 0
	while (i < items.length) {
		var it = items[i]

		// 连音符：整体包裹 T(...)
		if (it.tuplet) {
			var group = it.tuplet
			var start = i
			while (i < items.length && items[i].tuplet === group) i++
			var members = items.slice(start, i)
			var allShort = members.every(function (m) { return m.beats < 1 })
			if (allShort) {
				// 按组加括号；括号层数按“记谱音值”（乘回连音比例）计算
				var ratio = group.ratio || 1
				var chunk = members.length <= 6 ? members.length : 3
				var parts = []
				for (var k = 0; k < members.length; k += chunk) {
					var seg = members.slice(k, k + chunk)
					var written = Math.min.apply(null, seg.map(function (m) { return m.beats })) * ratio
					parts.push(repeatChar('(', beamDepth(written)) +
						seg.map(function (m) { return m.token }).join('') + repeatChar(')', beamDepth(written)))
				}
				out.push('T' + parts.join(''))
			} else {
				out.push('T')
				for (var j = 0; j < members.length; j++) {
					emitLongToken(out, members[j].token, members[j].beats)
				}
			}
			pos += members.reduce(function (s, m) { return s + m.beats }, 0)
			continue
		}

		// 短音符（不足一拍）：先按“时值相同”切段（混合时值不能共用一组符杠），
		// 再在每段内按拍位对齐分组
		if (it.beats < 1 - 1e-6) {
			var run = []
			var j2 = i
			while (j2 < items.length) {
				var nx = items[j2]
				if (nx.tuplet || nx.beats >= 1 - 1e-6) break
				run.push(nx)
				j2++
			}
			i = j2
			var k2 = 0
			while (k2 < run.length) {
				var v = run[k2].beats
				var groupSize = v >= 0.5 - 1e-6 ? 2 : (v >= 0.25 - 1e-6 ? 4 : 8)
				var members2 = []
				var sum = 0
				var frac = pos % 1
				var beatRemain = Math.abs(frac) < 1e-6 ? 1 : 1 - frac
				while (k2 + members2.length < run.length) {
					var nx2 = run[k2 + members2.length]
					if (Math.abs(nx2.beats - v) > 1e-6) break
					if (members2.length > 0 && sum + v > beatRemain + 1e-6) break
					if (members2.length >= groupSize) break
					members2.push(nx2)
					sum += v
				}
				var depth = beamDepth(v)
				out.push(repeatChar('(', depth) + members2.map(function (m) { return m.token }).join('') + repeatChar(')', depth))
				pos += sum
				k2 += members2.length
			}
			continue
		}

		// 一拍及以上的音：token + 附点 + 延音线
		emitLongToken(out, it.token, it.beats)
		pos += it.beats
		i++
	}

	return out.join(' ')
}

// ---------------------------------------------------------------------------
// 主入口

/**
 * 由中间模型生成 Sparks NMN 文档。
 * @param {object} model 见文件头注释
 * @returns {{code: string, warnings: string[]}}
 */
function buildNMN(model) {
	var warnings = []
	var staffLines = []
	var seenKeys = {}

	for (var si = 0; si < model.staves.length; si++) {
		var staff = model.staves[si]
		var tonicPc = (((7 * model.concertKey) % 12) + 12) % 12
		seenKeys[tonicPc] = true

		var measureBeats = staff.measureBeats || model.sigN * (4 / model.sigD) || 4
		var nMeasures = 0
		for (var vi = 0; vi < staff.voices.length; vi++) {
			nMeasures = Math.max(nMeasures, staff.voices[vi].length)
		}

		var measuresText = []
		for (var mi = 0; mi < nMeasures; mi++) {
			// 多声部：选择事件数最多的声部作为输出线（旋律/节奏骨架）
			var best = null
			for (var vj = 0; vj < staff.voices.length; vj++) {
				var mEvents = staff.voices[vj][mi] || []
				if (!best || mEvents.length > best.length) best = mEvents
			}
			best = (best || []).slice().sort(function (a, b) { return a.startBeats - b.startBeats })

			// 事件 → token 项，空隙与小节尾部用休止符填充
			// 注意：同一连音组的连续事件必须共享同一个 tuplet 对象（renderMeasure 按对象同一性分组）
			var items = []
			var cursor = 0
			var lastTuplet = null, lastTupletRatio = 0
			for (var ei = 0; ei < best.length; ei++) {
				var ev = best[ei]
				if (ev.startBeats > cursor + 1e-6) {
					items.push({ token: '0', beats: ev.startBeats - cursor, tuplet: null })
					cursor = ev.startBeats
					lastTuplet = null; lastTupletRatio = 0
				}
				var token = ev.isRest ? '0' : pitchToToken(ev.pitch, tonicPc, ev.acc)
				var tuplet = null
				if (ev.tupletRatio > 1) {
					if (lastTuplet && Math.abs(lastTupletRatio - ev.tupletRatio) < 1e-9) {
						tuplet = lastTuplet
					} else {
						tuplet = { ratio: ev.tupletRatio }
						lastTuplet = tuplet
						lastTupletRatio = ev.tupletRatio
					}
				} else {
					lastTuplet = null; lastTupletRatio = 0
				}
				items.push({ token: token, beats: ev.beats, tuplet: tuplet })
				cursor = ev.startBeats + ev.beats
			}
			if (cursor < measureBeats - 0.01) {
				items.push({ token: '0', beats: measureBeats - cursor, tuplet: null })
				cursor = measureBeats
			}

			if (items.length === 0) {
				measuresText.push('empty')
			} else {
				if (Math.abs(cursor - measureBeats) > 0.02) {
					warnings.push((staff.name || ('声部' + (si + 1))) + ' 第 ' + (mi + 1) + ' 小节时值与拍号不符，渲染结果可能不正确')
				}
				measuresText.push(renderMeasure(items))
			}
		}

		var lineText = measuresText.join(' | ') + ' |||'
		staffLines.push(staff.name ? 'N["' + staff.name + '"]: ' + lineText : 'N: ' + lineText)
	}

	if (Object.keys(seenKeys).length > 1) {
		warnings.push('各声部调号不一致，简谱仅支持单一调号，请以第一声部为准人工检查')
	}

	// 组装文档
	var docLines = []
	if (model.title) docLines.push('Dt: ' + model.title)
	if (model.subtitle) docLines.push('Ds: ' + model.subtitle)
	if (model.composer) docLines.push('Da[作曲]: ' + model.composer)
	if (model.lyricist) docLines.push('Da[作词]: ' + model.lyricist)
	if (model.arranger) docLines.push('Da[编曲]: ' + model.arranger)

	var ck = model.concertKey || 0
	var keyName = KEY_NAMES[String(ck)] !== undefined ? KEY_NAMES[String(ck)]
		: (PC_TO_KEY_NAME[((7 * ck) % 12 + 12) % 12] || 'C')
	var props = 'P: 1=' + keyName + ' ' + model.sigN + '/' + model.sigD
	if (model.qpm) props += ' qpm=' + model.qpm
	docLines.push(props)
	docLines.push('---')
	docLines = docLines.concat(staffLines)

	// 去重 warnings
	var seen = {}
	var deduped = []
	for (var w = 0; w < warnings.length; w++) {
		if (!seen[warnings[w]]) { seen[warnings[w]] = true; deduped.push(warnings[w]) }
	}

	return { code: docLines.join('\n'), warnings: deduped }
}

// Node 测试导出（QML 中忽略）
if (typeof module !== 'undefined' && module.exports) {
	module.exports = {
		buildNMN: buildNMN,
		pitchToToken: pitchToToken,
		renderMeasure: renderMeasure,
		emitLongToken: emitLongToken,
		beamDepth: beamDepth
	}
}