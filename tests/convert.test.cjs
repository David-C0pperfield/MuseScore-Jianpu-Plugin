/**
 * jianpu-convert.js 单元测试（Node 运行：node tests/convert.test.cjs）
 */
const assert = require('assert')
const { buildNMN, pitchToToken, emitLongToken } = require('../jianpu-convert.js')

let passed = 0
function check(name, fn) {
	try { fn(); passed++; console.log('  ✓ ' + name) }
	catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1 }
}

console.log('pitchToToken:')
check('C 大调中央 C → 1', () => assert.strictEqual(pitchToToken(60, 0, ''), '1'))
check('C 大调 C5 → 1e', () => assert.strictEqual(pitchToToken(72, 0, ''), '1e'))
check('C 大调 C3 → 1d', () => assert.strictEqual(pitchToToken(48, 0, ''), '1d'))
check('F 大调（-1）C4 → 5d', () => assert.strictEqual(pitchToToken(60, 5, ''), '5d'))
check('F 大调 Eb4 → b7d', () => assert.strictEqual(pitchToToken(63, 5, 'flat'), 'b7d'))
check('F 大调 F4 → 1', () => assert.strictEqual(pitchToToken(65, 5, ''), '1'))
check('C 大调 F#4 带升号 → #4', () => assert.strictEqual(pitchToToken(66, 0, 'sharp'), '#4'))
check('C 大调 Bb4 带降号 → b7', () => assert.strictEqual(pitchToToken(70, 0, 'flat'), 'b7'))
check('C 大调无记号 Bb4 → b7（默认降）', () => assert.strictEqual(pitchToToken(70, 0, ''), 'b7'))
check('C 大调无记号 C#4 → #1（惯例升）', () => assert.strictEqual(pitchToToken(61, 0, ''), '#1'))
check('C 大调还原记号 → =4', () => assert.strictEqual(pitchToToken(65, 0, 'natural'), '=4'))

console.log('emitLongToken:')
function emitTok(token, beats) { const o = []; emitLongToken(o, token, beats); return o.join(' ') }
check('1 拍 → 1', () => assert.strictEqual(emitTok('1', 1), '1'))
check('2 拍 → 1 -', () => assert.strictEqual(emitTok('1', 2), '1 -'))
check('1.5 拍 → 1.', () => assert.strictEqual(emitTok('1', 1.5), '1.'))
check('3 拍 → 1 - -', () => assert.strictEqual(emitTok('1', 3), '1 - -'))
check('3.5 拍 → 1. - -', () => assert.strictEqual(emitTok('1', 3.5), '1. - -'))
check('4 拍 → 1 - - -', () => assert.strictEqual(emitTok('1', 4), '1 - - -'))
check('2.5 拍 → 1. -', () => assert.strictEqual(emitTok('1', 2.5), '1. -'))
check('6 拍 → 1 - - - - -', () => assert.strictEqual(emitTok('1', 6), '1 - - - - -'))

console.log('buildNMN 集成:')

function ev(startBeats, beats, pitch, opts) {
	opts = opts || {}
	return {
		startBeats, beats,
		pitch: pitch === undefined ? 0 : pitch,
		acc: opts.acc || '',
		tupletRatio: opts.tupletRatio || 0,
		isRest: !!opts.isRest
	}
}

check('单谱表 C 大调音阶', () => {
	const model = {
		title: '测试', concertKey: 0, sigN: 4, sigD: 4, qpm: 0,
		staves: [{
			name: '', measureBeats: 4,
			voices: [[
				[ev(0, 1, 60), ev(1, 1, 62), ev(2, 1, 64), ev(3, 1, 65)],
				[ev(0, 4, 67)]
			]]
		}]
	}
	const r = buildNMN(model)
	assert.strictEqual(r.code, [
		'Dt: 测试',
		'P: 1=C 4/4',
		'---',
		'N: 1 2 3 4 | 5 - - - |||'
	].join('\n'))
	assert.deepStrictEqual(r.warnings, [])
})

check('多谱表命名 + qpm（G 大调）', () => {
	const model = {
		title: '', concertKey: 1, sigN: 4, sigD: 4, qpm: 144,
		staves: [
			{ name: 'Piano 1', measureBeats: 4, voices: [[ [ev(0, 4, 67)] ]] },
			{ name: 'Piano 2', measureBeats: 4, voices: [[ [ev(0, 4, 43)] ]] }
		]
	}
	const r = buildNMN(model)
	assert.ok(r.code.includes('P: 1=G 4/4 qpm=144'))
	// G 大调：G4=1，G2=1dd
	assert.ok(r.code.includes('N["Piano 1"]: 1 - - - |||'), r.code)
	assert.ok(r.code.includes('N["Piano 2"]: 1dd - - - |||'), r.code)
})

check('三连音', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: '', measureBeats: 4,
			voices: [[ [
				ev(0, 1 / 3, 67, { tupletRatio: 1.5 }),
				ev(1 / 3, 1 / 3, 69, { tupletRatio: 1.5 }),
				ev(2 / 3, 1 / 3, 71, { tupletRatio: 1.5 }),
				ev(1, 3, 72)
			] ]]
		}]
	}
	const r = buildNMN(model)
	assert.ok(r.code.includes('T(567) 1e - - |||'), r.code)
})

check('十六分音符分组', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: '', measureBeats: 4,
			voices: [[ [
				ev(0, 0.25, 60), ev(0.25, 0.25, 62), ev(0.5, 0.25, 64), ev(0.75, 0.25, 65),
				ev(1, 0.25, 67), ev(1.25, 0.25, 65), ev(1.5, 0.25, 64), ev(1.75, 0.25, 62)
			] ]]
		}]
	}
	const r = buildNMN(model)
	// C 大调：60,62,64,65 → 1,2,3,4；67,65,64,62 → 5,4,3,2；余 2 拍补休止
	assert.ok(r.code.includes('((1234)) ((5432)) 0 - |||'), r.code)
})

check('混合时值分段（八分+十六分）', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: '', measureBeats: 4,
			voices: [[ [
				ev(0, 0.5, 60),           // 八分
				ev(0.5, 0.25, 62), ev(0.75, 0.25, 64),  // 两个十六分（同一拍内余量）
				ev(1, 1, 65), ev(2, 1, 67), ev(3, 1, 60)
			] ]]
		}]
	}
	const r = buildNMN(model)
	// 八分单独一组 (1)，十六分一组 ((23))
	assert.ok(r.code.includes('(1) ((23)) 4 5 1 |||'), r.code)
})

check('空隙补休止符', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: '', measureBeats: 4,
			voices: [[ [ ev(1, 1, 60), ev(2, 2, 62) ] ]]
		}]
	}
	const r = buildNMN(model)
	assert.ok(r.code.includes('0 1 2 - |||'), r.code)
})

check('多声部选事件多的声部', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: '', measureBeats: 4,
			voices: [
				[ [ev(0, 2, 48), ev(2, 2, 55)] ],                    // 声部1：2 个事件
				[ [ev(0, 0.5, 72), ev(0.5, 0.5, 71), ev(1, 0.5, 72), ev(1.5, 0.5, 74),
				   ev(2, 0.5, 76), ev(2.5, 0.5, 74), ev(3, 0.5, 72), ev(3.5, 0.5, 71)] ]  // 声部2：8 个
			]
		}]
	}
	const r = buildNMN(model)
	// 8 个八分音按拍两两分组：72,71→1e7；72,74→1e2e；76,74→3e2e；72,71→1e7
	assert.ok(r.code.includes('(1e7) (1e2e) (3e2e) (1e7) |||'), r.code)
})

check('时值不符给出警告', () => {
	const model = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: 'X', measureBeats: 4,
			voices: [[ [ev(0, 3, 60)] ]]  // 只有 3 拍 → 会补休止符到 4 拍，无警告
		}]
	}
	const r1 = buildNMN(model)
	assert.deepStrictEqual(r1.warnings, [], '补休止符后不应有警告')

	const model2 = {
		concertKey: 0, sigN: 4, sigD: 4,
		staves: [{
			name: 'X', measureBeats: 4,
			voices: [[ [ev(0, 5, 60)] ]]  // 5 拍超出
		}]
	}
	const r2 = buildNMN(model2)
	assert.ok(r2.warnings.length === 1 && r2.warnings[0].includes('时值与拍号不符'), JSON.stringify(r2.warnings))
})

check('完整文档头', () => {
	const model = {
		title: 'T', subtitle: 'S', composer: 'C', lyricist: 'L', arranger: 'A',
		concertKey: -1, sigN: 6, sigD: 8, qpm: 72,
		staves: [{ name: 'P', measureBeats: 3, voices: [[ [ev(0, 3, 65)] ]] }]
	}
	const r = buildNMN(model)
	const lines = r.code.split('\n')
	assert.strictEqual(lines[0], 'Dt: T')
	assert.strictEqual(lines[1], 'Ds: S')
	assert.strictEqual(lines[2], 'Da[作曲]: C')
	assert.strictEqual(lines[3], 'Da[作词]: L')
	assert.strictEqual(lines[4], 'Da[编曲]: A')
	assert.strictEqual(lines[5], 'P: 1=F 6/8 qpm=72')
	assert.strictEqual(lines[6], '---')
})

console.log(`\n${passed} 项通过${process.exitCode ? '（有失败）' : ''}`)