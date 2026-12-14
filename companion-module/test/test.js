// Checks the module's definitions, and if ShowCue is listening on 127.0.0.1:53001, drives it for real.
import { ShowCueClient } from '../src/client.js'
import { buildActions } from '../src/actions.js'
import { buildFeedbacks, FEEDBACK_IDS } from '../src/feedbacks.js'
import { buildVariables, variableValues } from '../src/variables.js'
import { buildPresets } from '../src/presets.js'

let failures = 0
const ok = (cond, msg) => { console.log(`${cond ? '  ✓' : '  ✗'} ${msg}`); if (!cond) failures++ }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function check(self, label) {
	console.log(`\n${label}`)
	const actions = buildActions(self), feedbacks = buildFeedbacks(self), vars = buildVariables(self)
	const { structure, presets } = buildPresets(self)
	ok(FEEDBACK_IDS.every((id) => feedbacks[id]) && Object.keys(feedbacks).length === FEEDBACK_IDS.length, `${FEEDBACK_IDS.length} feedbacks defined and listed`)
	for (const [id, a] of Object.entries({ ...actions, ...feedbacks })) {
		for (const o of a.options) if (o.type === 'dropdown' && !o.allowCustom) ok(o.choices.some((c) => c.id === o.default), `${id}.${o.id} default is one of its choices`)
	}
	let refs = 0, bad = []
	const optOk = (defn, opts) => Object.keys(opts).every((k) => defn.options.some((o) => o.id === k))
	for (const [pid, p] of Object.entries(presets)) {
		if (p.type !== 'simple' || !p.name || !p.style || typeof p.style.text !== 'string') bad.push(pid + ' shape')
		for (const s of p.steps) for (const a of [...s.down, ...s.up]) { refs++; if (!actions[a.actionId] || !optOk(actions[a.actionId], a.options)) bad.push(`${pid} → action ${a.actionId}`) }
		for (const f of p.feedbacks) { refs++; if (!feedbacks[f.feedbackId] || !optOk(feedbacks[f.feedbackId], f.options)) bad.push(`${pid} → feedback ${f.feedbackId}`) }
	}
	ok(!bad.length, `${Object.keys(presets).length} presets, ${refs} action/feedback references all valid${bad.length ? ': ' + bad.join(', ') : ''}`)
	const inStructure = new Set()
	for (const sec of structure) for (const d of sec.definitions) typeof d === 'string' ? inStructure.add(d) : d.presets.forEach((x) => inStructure.add(x))
	ok([...inStructure].every((id) => presets[id]) && inStructure.size === Object.keys(presets).length, `every preset is placed in a section (${structure.map((s) => s.name).join(', ')})`)
	const textVars = Object.values(presets).flatMap((p) => [...p.style.text.matchAll(/\$\(showcue:([a-z0-9_]+)\)/g)].map((m) => m[1]))
	ok(textVars.every((n) => vars[n]), `preset texts only use defined variables (${new Set(textVars).size} used)`)
	return { actions, feedbacks, vars, presets }
}

// ---- 1. definitions with an empty and a typical show ----
const blank = { label: 'showcue', show: { title: '', lists: [], cues: [], buttons: [] }, state: {}, clients: [], send() {} }
check(blank, 'Empty show (before connecting)')
const sample = {
	label: 'showcue', state: {}, clients: [], sent: [], send(a, args) { this.sent.push([a, args]) },
	show: {
		title: 'Sample', lists: [{ id: 'main', name: 'Main', index: 1 }, { id: 'hz', name: 'Haze', index: 2 }],
		cues: [{ id: 'a', number: '1', name: 'Song', type: 'audio', list: 'main', top: true }, { id: 'b', number: 'HZON', name: 'Haze on', type: 'light', list: 'hz', top: true, manual: true, color: '#22c55e' }],
		buttons: [{ index: 1, label: 'Logo', color: '#1d4ed8', action: 'cue-toggle', cue: 'LOGO' }, { index: 2, label: 'PANIC', color: '#7f1d1d', action: 'panic' }],
	},
}
const d = check(sample, 'Sample show (2 lists, button-only cue, panel buttons)')
d.actions.go.callback({ options: { list: '__active__' } })
d.actions.go.callback({ options: { list: 'hz' } })
d.actions.cue.callback({ options: { op: 'toggle', cue: 'HZON', fade: 2 } })
d.actions.clear.callback({ options: { what: 'clear-video', fade: 1 } })
d.actions.blackout.callback({ options: { mode: 'on' } })
d.actions.custom.callback({ options: { address: '/cue/B 6/start', arg: '' } })
ok(JSON.stringify(sample.sent) === JSON.stringify([['/go', undefined], ['/list/hz/go', undefined], ['/cue/HZON/toggle', [2]], ['/action/clear-video', [1]], ['/action/blackout/on', undefined], ['/cue/B 6/start', []]]), 'actions send the right ShowCue commands: ' + JSON.stringify(sample.sent))

// ---- 2. live, against a running ShowCue ----
const c = new ShowCueClient('127.0.0.1', Number(process.env.SHOWCUE_PORT) || 53001)
const got = { hello: null, show: null, state: {} }
c.on('hello', (m) => (got.hello = m))
c.on('show', (m) => (got.show = m))
c.on('state', (m) => Object.assign(got.state, m.values))
c.start()
await sleep(1500)
if (!c.connected) {
	console.log('\n(ShowCue not running on 127.0.0.1:53001 – live test skipped)')
} else {
	console.log('\nLive ShowCue')
	ok(!!got.hello && got.hello.app === 'ShowCue', `hello from ShowCue ${got.hello?.version} (${got.hello?.role})`)
	ok(!!got.show && got.show.cues.length > 0, `show “${got.show?.title}”: ${got.show?.lists.length} lists, ${got.show?.cues.length} cues, ${got.show?.buttons.length} buttons`)
	const live = { label: 'showcue', show: got.show, state: got.state, clients: [c], send: (a, args) => c.send(a, args) }
	const L = check(live, 'Definitions from the live show')
	const first = got.show.cues.find((x) => x.top && x.type === 'audio')
	ok(got.state.standby_number !== undefined, `standby is ${got.state.standby_number} “${got.state.standby_name}”`)
	L.actions.go.callback({ options: { list: '__active__' } })
	await sleep(1200)
	ok(String(got.state.running).split('|').includes(first.number), `GO → ${first.number} running (running=${got.state.running}), remaining ${got.state.remaining}`)
	ok(L.feedbacks.cue_running.callback({ options: { cue: first.number } }) === true, 'feedback “cue running” is on')
	ok(L.feedbacks.last_fired.callback({ options: { cue: first.number } }) === true && got.state.last_number === first.number, `last cue fired is ${got.state.last_number}`)
	ok(Number(got.state.progress) >= 0 && /^-\d+:\d\d$/.test(got.state.remaining || ''), `countdown variable ${got.state.remaining}, progress ${got.state.progress}%`)
	const vv = variableValues(live, got.state)
	ok(vv.standby_number !== undefined && vv.list, `variables: standby ${vv.standby_number}, list ${vv.list}, mode ${vv.mode}`)
	L.actions.pause.callback({ options: { mode: 'pause' } })
	await sleep(400)
	ok(L.feedbacks.paused.callback({ options: {} }) === true, 'pause → paused feedback on')
	L.actions.pause.callback({ options: { mode: 'resume' } })
	await sleep(400)
	ok(L.feedbacks.paused.callback({ options: {} }) === false, 'resume → paused feedback off')
	L.actions.blackout.callback({ options: { mode: 'on' } })
	await sleep(400)
	ok(L.feedbacks.blackout.callback({ options: {} }) === true, 'blackout on → feedback on')
	L.actions.blackout.callback({ options: { mode: 'off' } })
	if (got.show.buttons.length) {
		const b = got.show.buttons.find((x) => x.action === 'cue-toggle')
		if (b) {
			L.actions.button.callback({ options: { button: b.index } })
			await sleep(600)
			ok(L.feedbacks.button_active.callback({ options: { button: b.index } }) === true, `panel button ${b.index} “${b.label}” pressed → lit`)
			L.actions.button.callback({ options: { button: b.index } })
			await sleep(600)
			ok(L.feedbacks.button_active.callback({ options: { button: b.index } }) === false, `pressed again → off`)
		}
	}
	// enable / disable a cue
	const second = got.show.cues.find((x) => x.top && x.number && x.number !== first.number)
	L.actions.cue_enable.callback({ options: { op: 'toggle', cue: second.number } })
	await sleep(400)
	ok(L.feedbacks.cue_disabled.callback({ options: { cue: second.number } }) === true, `toggle → cue ${second.number} disabled (feedback on)`)
	L.actions.cue_enable.callback({ options: { op: 'enable', cue: second.number } })
	await sleep(400)
	ok(L.feedbacks.cue_disabled.callback({ options: { cue: second.number } }) === false, 'enable → feedback off')
	// lighting programming
	if ((got.show.groups || []).length) {
		const g = got.show.groups[0]
		L.actions.light_select_group.callback({ options: { group: g.id, add: false } })
		await sleep(400)
		ok(L.feedbacks.group_selected.callback({ options: { group: g.id } }) === true && got.state.selection_count !== '0', `select group “${g.name}” → group feedback on (${got.state.selection})`)
		L.actions.light_select_filter.callback({ options: { filter: 'odd' } })
		await sleep(400)
		ok(got.state.selection_count === '1', `filter odd → ${got.state.selection_count} of the group selected`)
		L.actions.light_select_filter.callback({ options: { filter: 'back' } })
		await sleep(400)
		ok(got.state.selection_count === '2', `filter back → ${got.state.selection_count} selected again`)
		L.actions.light_intensity.callback({ options: { level: 80 } })
		await sleep(400)
		ok(L.feedbacks.programmer_active.callback({ options: {} }) === true, `intensity → programmer has ${got.state.programmer_count} fixture(s)`)
		const before = got.show.cues.length
		L.actions.light_record.callback({ options: { to: 'new', fade: 1 } })
		await sleep(1600)
		ok(got.show.cues.length === before + 1 && got.show.cues.some((x) => x.type === 'light'), 'Record → a new light cue in the show')
		L.actions.light_clear.callback({ options: { how: 'all' } })
		await sleep(400)
		ok(L.feedbacks.programmer_active.callback({ options: {} }) === false && got.state.selection_count === '0', 'Clear everything → programmer empty')
		L.actions.light_select_fixtures.callback({ options: { fixtures: '1', add: false } })
		L.actions.light_park.callback({ options: { op: 'park', level: 100 } })
		await sleep(400)
		ok(L.feedbacks.parked.callback({ options: {} }) === true, `Park → ${got.state.parked_count} parked`)
		L.actions.light_park.callback({ options: { op: 'release' } })
		L.actions.light_blind.callback({ options: { mode: 'toggle' } })
		await sleep(400)
		ok(L.feedbacks.parked.callback({ options: {} }) === false && L.feedbacks.blind.callback({ options: {} }) === true, 'Release park → off; Blind toggle → on')
		L.actions.light_blind.callback({ options: { mode: 'off' } })
	}
	L.actions.panic.callback({ options: {} })
	L.actions.panic.callback({ options: {} })
	await sleep(800)
	ok(String(got.state.running || '') === '', 'PANIC twice → nothing running')
	// drop and reconnect
	c.sock.destroy()
	await sleep(2600)
	ok(c.connected, 'reconnects by itself after the connection drops')
}
c.stop()
console.log(failures ? `\n${failures} FAILED` : '\nAll passed')
process.exit(failures ? 1 : 0)
