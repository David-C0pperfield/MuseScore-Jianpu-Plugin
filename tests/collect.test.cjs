/**
 * jianpu-collect.js 遍历逻辑测试（Node 运行：node tests/collect.test.cjs）
 *
 * 用 mock 的 MuseScore API 模拟一个小型乐谱，验证：
 *  - 声部/小节遍历、小节边界检测
 *  - 时值（含附点、三连音折算）、延音合并、变音记号
 *  - 调号/拍号/拍速/标题提取、多谱表命名
 *  - collect → buildNMN 全链路输出
 */
const assert = require('assert')
const { collect } = require('../jianpu-collect.js')
const { buildNMN } = require('../jianpu-convert.js')

let passed = 0
function check(name, fn) {
	try { fn(); passed++; console.log('  ✓ ' + name) }
	catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1 }
}

// ---------------------------------------------------------------------------
// Mock MuseScore API

function frac(n, d) {
	function gcd(a, b) { return b ? gcd(b, a % b) : a }
	const g = gcd(n, d) || 1
	n /= g; d /= g
	return { numerator: n, denominator: d, str: n + '/' + d }
}

// Accidental 枚举 mock（与 engraving AccidentalType 顺序一致）
const AccidentalMock = { NONE: 0, FLAT: 1, NATURAL: 2, SHARP: 3, SHARP2: 4, FLAT2: 5 }

function chord(pitches, durFrac, opts) {
	opts = opts || {}
	return {
		notes: pitches.map(p => ({
			pitch: p,
			accidentalType: opts.accType || 0,
			tieForward: opts.tieF ? {} : null,
			tieBack: opts.tieB ? {} : null
		})),
		duration: durFrac,
		globalDuration: opts.globalDur || durFrac,
		tuplet: opts.tuplet || null
	}
}

function rest(durFrac) {
	return { notes: null, duration: durFrac, globalDuration: durFrac, tuplet: null }
}

const TRIPLET = { actualNotes: 3, normalNotes: 2 }

class MockCursor {
	constructor(score) { this.score = score; this._track = 0; this._i = 0; this._segs = [] }
	set track(t) { this._track = t }
	get track() { return this._track }
	rewind() { this._i = 0; this._segs = this.score._tracks[this._track] || [] }
	get segment() { return this._i < this._segs.length ? this._segs[this._i] : null }
	get element() { return this.segment ? this.segment.el : null }
	get measure() { return this.segment ? this.segment.m : null }
	get keySignature() { return this.score._keySig }
	get tempo() { return this.score._tempo }
	next() { this._i++; return this._i < this._segs.length }
}

/**
 * 构建 mock 乐谱：
 *  - Part "Piano"，2 个谱表（大谱表）
 *  - Staff 0 voice 0：
 *      m1: 四分 C4 D4 E4 F4
 *      m2: 八分三连音 G4 A4 B4 + 二分 C5 + 四分休止
 *      m3: 四分 C4（延音）+ 四分 C4（延音承接）+ 二分休止
 *  - Staff 1 voice 0：
 *      m1: 全音符 G2
 *  - 调号 C（0），拍号 4/4，qpm 120
 */
function buildMockScore() {
	const m1a = { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) }
	const m2a = { number: 2, ticks: frac(1, 1), timesigNominal: null }
	const m3a = { number: 3, ticks: frac(1, 1), timesigNominal: null }
	const m1b = { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) }

	// 每小节：{ m: 小节对象, els: 元素数组 }
	const staff0Voice0 = [
		{ m: m1a, els: [chord([60], frac(1, 4)), chord([62], frac(1, 4)), chord([64], frac(1, 4)), chord([65], frac(1, 4))] },
		{ m: m2a, els: [
			chord([67], frac(1, 8), { tuplet: TRIPLET, globalDur: frac(1, 12) }),
			chord([69], frac(1, 8), { tuplet: TRIPLET, globalDur: frac(1, 12) }),
			chord([71], frac(1, 8), { tuplet: TRIPLET, globalDur: frac(1, 12) }),
			chord([72], frac(1, 2)),
			rest(frac(1, 4))
		] },
		{ m: m3a, els: [
			chord([60], frac(1, 4), { tieF: true }),
			chord([60], frac(1, 4), { tieB: true }),
			rest(frac(1, 2))
		] }
	]
	const staff1Voice0 = [
		{ m: m1b, els: [chord([43], frac(1, 1))] }
	]

	// 展平为每 track 的 segment 序列
	const tracks = []
	for (let t = 0; t < 8; t++) tracks.push([])
	staff0Voice0.forEach(({ m: meas, els }) => {
		els.forEach(el => tracks[0].push({ el, m: meas })) // voice 0 → track 0
	})
	staff1Voice0.forEach(({ m: meas, els }) => {
		els.forEach(el => tracks[4].push({ el, m: meas }))
	})

	const score = {
		nstaves: 2,
		ntracks: 8,
		parts: [{ startTrack: 0, endTrack: 8, partName: 'Piano', longName: 'Piano' }],
		metaTag: (tag) => ({
			workTitle: 'Mock 曲',
			subtitle: '',
			composer: '测试 composer'
		}[tag] || ''),
		newCursor: () => new MockCursor(score),
		_keySig: 0,
		_tempo: 120,
		_tracks: tracks
	}
	return score
}

// ---------------------------------------------------------------------------

console.log('collect + buildNMN 全链路（mock 乐谱）:')

const score = buildMockScore()
const model = collect(score, { Accidental: AccidentalMock })

check('元信息提取', () => {
	assert.strictEqual(model.title, 'Mock 曲')
	assert.strictEqual(model.composer, '测试 composer')
	assert.strictEqual(model.concertKey, 0)
	assert.strictEqual(model.sigN, 4)
	assert.strictEqual(model.sigD, 4)
	assert.strictEqual(model.qpm, 120)
})

check('谱表命名（大谱表加序号）', () => {
	assert.strictEqual(model.staves[0].name, 'Piano 1')
	assert.strictEqual(model.staves[1].name, 'Piano 2')
})

check('声部与小节结构', () => {
	assert.strictEqual(model.staves[0].voices.length, 4, '4 个声部 track')
	assert.strictEqual(model.staves[0].voices[0].length, 3, 'voice0 有 3 小节')
	assert.strictEqual(model.staves[0].voices[1].length, 0, '空声部无小节')
	assert.strictEqual(model.staves[1].voices[0].length, 1)
})

check('事件时值与三连音折算', () => {
	const m2 = model.staves[0].voices[0][1]
	assert.strictEqual(m2.length, 5)
	assert.ok(Math.abs(m2[0].beats - 1 / 3) < 1e-9, '三连音八分实际 1/3 拍, got ' + m2[0].beats)
	assert.ok(Math.abs(m2[0].tupletRatio - 1.5) < 1e-9)
	assert.strictEqual(m2[3].beats, 2, '二分 = 2 拍')
	assert.strictEqual(m2[4].isRest, true)
})

check('同小节延音合并', () => {
	const m3 = model.staves[0].voices[0][2]
	assert.strictEqual(m3.length, 2, '两个延音四分合并为 1 个事件 + 1 个休止')
	assert.strictEqual(m3[0].beats, 2)
	assert.strictEqual(m3[0].isRest, false)
	assert.strictEqual(m3[1].isRest, true)
})

check('startBeats 计算', () => {
	const m1 = model.staves[0].voices[0][0]
	assert.deepStrictEqual(m1.map(e => e.startBeats), [0, 1, 2, 3])
	const m2 = model.staves[0].voices[0][1]
	assert.ok(Math.abs(m2[3].startBeats - 1) < 1e-9, '二分音符从第 1 拍开始')
	assert.strictEqual(m2[4].startBeats, 3)
})

check('全链路 NMN 输出', () => {
	const r = buildNMN(model)
	const expected = [
		'Dt: Mock 曲',
		'Da[作曲]: 测试 composer',
		'P: 1=C 4/4 qpm=120',
		'---',
		'N["Piano 1"]: 1 2 3 4 | T(567) 1e - 0 | 1 - 0 - |||',
		'N["Piano 2"]: 5dd - - - |||'
	].join('\n')
	assert.strictEqual(r.code, expected)
	assert.deepStrictEqual(r.warnings, [])
})

check('变音记号（F# / bE / 还原）', () => {
	const s2 = buildMockScore()
	// 替换 staff0 voice0 m1 为：F#4(升) E4(无) Eb4(降) E4(还原)
	s2._tracks[0] = [
		{ el: chord([66], frac(1, 4), { accType: 3 }), m: { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) } },
		{ el: chord([64], frac(1, 4)), m: { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) } },
		{ el: chord([63], frac(1, 4), { accType: 1 }), m: { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) } },
		{ el: chord([64], frac(1, 4), { accType: 2 }), m: { number: 1, ticks: frac(1, 1), timesigNominal: frac(4, 4) } }
	]
	const m = collect(s2, { Accidental: AccidentalMock })
	const r = buildNMN(m)
	// F#4→#4，E4→3，bE4→b3，E4(还原)→=3
	assert.ok(r.code.includes('N["Piano 1"]: #4 3 b3 =3 |||'), r.code)
})

check('F 大调（concertKey=-1）', () => {
	const s3 = buildMockScore()
	s3._keySig = -1
	const m = collect(s3, { Accidental: AccidentalMock })
	assert.strictEqual(m.concertKey, -1)
	const r = buildNMN(m)
	assert.ok(r.code.includes('P: 1=F 4/4'))
	// C4 在 F 大调为 5d
	assert.ok(r.code.includes('5d 6d 7d 1 |'), r.code)
})

check('拍号兜底：timesigNominal 缺失时按小节长度推断', () => {
	const s4 = buildMockScore()
	s4._tracks[0][0].m.timesigNominal = null // 第一小节没有拍号信息
	const m = collect(s4, { Accidental: AccidentalMock })
	assert.strictEqual(m.sigN, 4)
	assert.strictEqual(m.sigD, 4)
})

console.log(`\n${passed} 项通过${process.exitCode ? '（有失败）' : ''}`)