// Actions: each one sends a ShowCue command (the same addresses as ShowCue's OSC input).
export const ACTIVE = '__active__'
const enc = (s) => encodeURIComponent(String(s))

export function listChoices(self, withActive) {
	const out = withActive ? [{ id: ACTIVE, label: 'The list on screen' }] : []
	for (const l of self.show.lists) out.push({ id: l.id, label: `${l.index}. ${l.name}` })
	if (!out.length) out.push({ id: 'main', label: 'Main' })
	return out
}
export function cueChoices(self, filter = () => true) {
	const seen = new Set()
	const out = []
	for (const c of self.show.cues) {
		if (!c.number || seen.has(c.number) || !filter(c)) continue
		seen.add(c.number)
		const list = self.show.lists.length > 1 ? (self.show.lists.find((l) => l.id === c.list) || {}).name : ''
		out.push({ id: c.number, label: `${c.number} – ${c.name}${list ? '  (' + list + ')' : ''}${c.manual ? '  [button]' : ''}` })
	}
	return out
}
export function buttonChoices(self) {
	const out = self.show.buttons.map((b) => ({ id: b.index, label: `${b.index}. ${b.label || 'Button'}` }))
	return out.length ? out : [{ id: 1, label: '1' }]
}
const listChoice = (self, withActive, id = 'list', label = 'Cue list') => {
	const choices = listChoices(self, withActive)
	return { type: 'dropdown', id, label, choices, default: choices[0].id }
}
const cueField = (self, label = 'Cue number') => {
	const choices = cueChoices(self)
	return { type: 'dropdown', id: 'cue', label, choices, default: choices[0]?.id ?? '', allowCustom: true, minChoicesForSearch: 8 }
}
const fadeField = (def = 0) => ({ type: 'number', id: 'fade', label: 'Fade (seconds)', default: def, min: 0, max: 60, step: 0.5 })

const KINDS = [
	{ id: 'intensity', label: 'Intensity' },
	{ id: 'colour', label: 'Colour' },
	{ id: 'position', label: 'Position' },
	{ id: 'beam', label: 'Beam' },
]
export function groupChoices(self) {
	const out = (self.show.groups || []).map((g) => ({ id: g.id, label: `${g.index}. ${g.name}` }))
	return out.length ? out : [{ id: '1', label: 'Group 1' }]
}
export function paletteChoices(self) {
	const out = (self.show.palettes || []).map((p) => ({ id: p.id, label: `${(KINDS.find((k) => k.id === p.kind) || { label: p.kind }).label}: ${p.name}` }))
	return out.length ? out : [{ id: '', label: '(no palettes yet)' }]
}
export function fxChoices(self) {
	const out = (self.show.fx || []).map((x) => ({ id: x.id, label: x.name }))
	return out.length ? out : [{ id: '', label: '(no FX yet)' }]
}
const modeField = (extra = []) => ({
	type: 'dropdown',
	id: 'mode',
	label: 'Mode',
	default: 'toggle',
	disableAutoExpression: true,
	choices: [{ id: 'toggle', label: 'Toggle' }, { id: 'on', label: 'On' }, { id: 'off', label: 'Off' }, ...extra],
})
const pctField = (id, label, def) => ({ type: 'number', id, label, default: def, min: 0, max: 100, step: 1 })

export function buildActions(self) {
	const send = (a, args) => self.send(a, args)
	return {
		go: {
			name: 'GO',
			description: 'Fire the standby cue and move to the next one',
			options: [listChoice(self, true)],
			callback: ({ options }) => (options.list === ACTIVE || !options.list ? send('/go') : send(`/list/${enc(options.list)}/go`)),
		},
		standby: {
			name: 'Standby: next / previous',
			options: [
				{
					type: 'dropdown',
					id: 'dir',
					label: 'Move',
					default: 'next',
					choices: [
						{ id: 'next', label: 'Next cue' },
						{ id: 'previous', label: 'Previous cue' },
					],
					disableAutoExpression: true,
				},
				listChoice(self, true),
			],
			callback: ({ options }) =>
				options.list === ACTIVE || !options.list
					? send(`/playhead/${options.dir}`)
					: send(`/list/${enc(options.list)}/playhead/${options.dir}`),
		},
		standby_cue: {
			name: 'Standby: set to a cue',
			options: [cueField(self)],
			callback: ({ options }) => send(`/playhead/${enc(options.cue)}`),
		},
		cue: {
			name: 'Cue: fire / stop / toggle',
			description: 'Fire a cue by number without moving the standby (or GO from it)',
			options: [
				{
					type: 'dropdown',
					id: 'op',
					label: 'Do',
					default: 'start',
					disableAutoExpression: true,
					choices: [
						{ id: 'start', label: 'Fire (standby stays where it is)' },
						{ id: 'toggle', label: 'Fire / stop (toggle)' },
						{ id: 'stop', label: 'Stop' },
						{ id: 'go', label: 'Standby on it and GO' },
					],
				},
				cueField(self),
				{ ...fadeField(0), label: 'Fade when stopping by toggle (s)', isVisibleExpression: `$(options:op) == 'toggle'` },
			],
			callback: ({ options }) => send(`/cue/${enc(options.cue)}/${options.op}`, options.op === 'toggle' ? [Number(options.fade) || 0] : []),
		},
		button: {
			name: 'Press a ShowCue panel button',
			description: 'Does whatever that button on ShowCue’s button panel does',
			options: [{ type: 'dropdown', id: 'button', label: 'Button', choices: buttonChoices(self), default: buttonChoices(self)[0].id, allowCustom: true }],
			callback: ({ options }) => send(`/button/${Number(options.button) || 1}`),
		},
		pause: {
			name: 'Pause / resume everything',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'toggle',
					disableAutoExpression: true,
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'pause', label: 'Pause' },
						{ id: 'resume', label: 'Resume' },
					],
				},
			],
			callback: ({ options }) => send(options.mode === 'toggle' ? '/togglepause' : `/${options.mode}`),
		},
		panic: { name: 'PANIC (fade everything out; twice = stop now)', options: [], callback: () => send('/panic') },
		stop_all: { name: 'Stop everything now', options: [], callback: () => send('/stop') },
		clear: {
			name: 'Clear audio / video',
			options: [
				{
					type: 'dropdown',
					id: 'what',
					label: 'Clear',
					default: 'clear-audio',
					disableAutoExpression: true,
					choices: [
						{ id: 'clear-audio', label: 'All audio' },
						{ id: 'clear-video', label: 'All video & slides' },
						{ id: 'clear-all', label: 'Audio and video' },
					],
				},
				fadeField(1),
			],
			callback: ({ options }) => send(`/action/${options.what}`, [Number(options.fade) || 0]),
		},
		list_select: {
			name: 'Cue list: show on screen',
			options: [listChoice(self, false)],
			callback: ({ options }) => send(`/list/${enc(options.list)}/select`),
		},
		list_stop: {
			name: 'Cue list: stop its cues',
			options: [listChoice(self, false)],
			callback: ({ options }) => send(`/list/${enc(options.list)}/stop`),
		},
		blackout: {
			name: 'Lighting: blackout',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'toggle',
					disableAutoExpression: true,
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
				},
			],
			callback: ({ options }) => send(options.mode === 'toggle' ? '/action/blackout' : `/action/blackout/${options.mode}`),
		},
		release_lights: {
			name: 'Lighting: release to defaults',
			options: [fadeField(2)],
			callback: ({ options }) => send('/action/release-lights', [Number(options.fade) || 0]),
		},
		dmx: {
			name: 'Lighting: DMX output on / off',
			description: 'Turns DMX output on that ShowCue computer on or off',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'toggle',
					disableAutoExpression: true,
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
				},
			],
			callback: ({ options }) => send(options.mode === 'toggle' ? '/action/dmx-toggle' : `/action/dmx/${options.mode}`),
		},
		cue_enable: {
			name: 'Cue: enable / disable',
			description: 'Turn a cue on or off in the list (a disabled cue is skipped by GO and won’t fire)',
			options: [
				{
					type: 'dropdown',
					id: 'op',
					label: 'Do',
					default: 'toggle',
					disableAutoExpression: true,
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'enable', label: 'Enable' },
						{ id: 'disable', label: 'Disable' },
					],
				},
				cueField(self),
			],
			callback: ({ options }) => (options.op === 'toggle' ? send(`/cue/${enc(options.cue)}/armed`) : send(`/cue/${enc(options.cue)}/${options.op}`)),
		},
		mode: {
			name: 'ShowCue: show / edit mode',
			options: [
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'toggle',
					disableAutoExpression: true,
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'show', label: 'Show mode' },
						{ id: 'edit', label: 'Edit mode' },
					],
				},
			],
			callback: ({ options }) => send(`/mode/${options.mode}`),
		},
		save: { name: 'ShowCue: save the show', options: [], callback: () => send('/save') },
		// ---- lighting programming ----
		light_record: {
			name: 'Lighting: Record',
			description: 'Record the programmer: updates the cue being edited, otherwise a new light cue after the selected cue',
			options: [
				{
					type: 'dropdown',
					id: 'to',
					label: 'Record to',
					default: 'auto',
					disableAutoExpression: true,
					choices: [
						{ id: 'auto', label: 'Cue being edited, else a new cue' },
						{ id: 'new', label: 'Always a new cue' },
					],
				},
				{ type: 'number', id: 'fade', label: 'Fade for a new cue (s)', default: 2, min: 0, max: 60, step: 0.5 },
			],
			callback: ({ options }) => send(options.to === 'new' ? '/light/record/new' : '/light/record', [Number(options.fade) || 0]),
		},
		light_update: { name: 'Lighting: Update cue (merge programmer)', description: 'Into the cue being edited, or the selected light cue', options: [], callback: () => send('/light/update') },
		light_clear: {
			name: 'Lighting: Clear programmer',
			options: [
				{
					type: 'dropdown',
					id: 'how',
					label: 'Clear',
					default: 'console',
					disableAutoExpression: true,
					choices: [
						{ id: 'console', label: 'Like a console (selection first, then programmer)' },
						{ id: 'all', label: 'Everything at once' },
					],
				},
			],
			callback: ({ options }) => send(options.how === 'all' ? '/light/clear/all' : '/light/clear'),
		},
		light_select_group: {
			name: 'Lighting: select a group',
			options: [
				{ type: 'dropdown', id: 'group', label: 'Group', choices: groupChoices(self), default: groupChoices(self)[0].id, allowCustom: true },
				{ type: 'checkbox', id: 'add', label: 'Add to the selection', default: false },
			],
			callback: ({ options }) => send(`/light/select/group/${enc(options.group)}`, options.add ? [options.group, 'add'] : []),
		},
		light_select_fixtures: {
			name: 'Lighting: select fixtures by number',
			options: [
				{ type: 'textinput', id: 'fixtures', label: 'Fixture numbers (e.g. 1-4, 7)', default: '1', useVariables: true },
				{ type: 'checkbox', id: 'add', label: 'Add to the selection', default: false },
			],
			callback: ({ options }) => send('/light/select/fixture', [String(options.fixtures || ''), options.add ? 'add' : 'set']),
		},
		light_select: {
			name: 'Lighting: select all / none / next / previous',
			options: [
				{
					type: 'dropdown',
					id: 'which',
					label: 'Select',
					default: 'none',
					disableAutoExpression: true,
					choices: [
						{ id: 'none', label: 'None' },
						{ id: 'all', label: 'All fixtures' },
						{ id: 'next', label: 'Next fixture' },
						{ id: 'previous', label: 'Previous fixture' },
					],
				},
			],
			callback: ({ options }) => send(`/light/select/${options.which}`),
		},
		light_select_filter: {
			name: 'Lighting: filter the selection (odd, even, left, right…)',
			options: [
				{
					type: 'dropdown',
					id: 'filter',
					label: 'Keep',
					default: 'odd',
					disableAutoExpression: true,
					choices: [
						{ id: 'odd', label: 'Odd (by fixture number)' },
						{ id: 'even', label: 'Even (by fixture number)' },
						{ id: 'third', label: '1 in 3' },
						{ id: 'left', label: 'Left half (stage plot)' },
						{ id: 'right', label: 'Right half (stage plot)' },
						{ id: 'upstage', label: 'Upstage half' },
						{ id: 'downstage', label: 'Downstage half' },
						{ id: 'outside', label: 'Outside' },
						{ id: 'inside', label: 'Inside' },
						{ id: 'first', label: 'First half (by number)' },
						{ id: 'second', label: 'Second half (by number)' },
						{ id: 'invert', label: 'Invert (the others of the same type)' },
						{ id: 'back', label: 'Back (undo the last filter)' },
					],
				},
			],
			callback: ({ options }) => send(`/light/select/filter/${options.filter}`),
		},
		light_intensity: {
			name: 'Lighting: set intensity of the selection',
			options: [pctField('level', 'Level (%)', 100)],
			callback: ({ options }) => send('/light/intensity', [Number(options.level) || 0]),
		},
		light_palette: {
			name: 'Lighting: apply a palette to the selection',
			options: [{ type: 'dropdown', id: 'palette', label: 'Palette', choices: paletteChoices(self), default: paletteChoices(self)[0].id, minChoicesForSearch: 8 }],
			callback: ({ options }) => {
				const p = (self.show.palettes || []).find((x) => x.id === options.palette)
				if (p) send(`/light/palette/${enc(p.kind)}/${enc(p.id)}`)
			},
		},
		light_fx: {
			name: 'Lighting: FX on the selection',
			options: [
				{ type: 'dropdown', id: 'fx', label: 'FX', choices: [{ id: '__stop__', label: 'Stop FX' }, ...fxChoices(self)], default: '__stop__', minChoicesForSearch: 8 },
			],
			callback: ({ options }) => send(options.fx === '__stop__' ? '/light/fx/stop' : `/light/fx/${enc(options.fx)}`),
		},
		light_park: {
			name: 'Lighting: Park / unpark',
			description: 'Hold the selected fixtures at a level on the rig, whatever cues do',
			options: [
				{
					type: 'dropdown',
					id: 'op',
					label: 'Do',
					default: 'park',
					disableAutoExpression: true,
					choices: [
						{ id: 'park', label: 'Park the selected fixtures' },
						{ id: 'unpark', label: 'Unpark the selected fixtures (all if none selected)' },
						{ id: 'release', label: 'Release every parked fixture' },
					],
				},
				{ ...pctField('level', 'Park at (%)', 100), isVisibleExpression: `$(options:op) == 'park'` },
			],
			callback: ({ options }) =>
				options.op === 'park' ? send('/light/park', [Number(options.level) || 0]) : options.op === 'release' ? send('/light/park/release') : send('/light/unpark'),
		},
		light_blind: {
			name: 'Lighting: Blind',
			description: 'Program without changing the rig',
			options: [modeField()],
			callback: ({ options }) => send(options.mode === 'toggle' ? '/light/blind' : `/light/blind/${options.mode}`),
		},
		light_locate: { name: 'Lighting: Locate the selection', options: [], callback: () => send('/light/locate') },
		light_grab: { name: 'Lighting: Grab from stage', description: 'Copy what the selected fixtures are doing on stage into the programmer', options: [], callback: () => send('/light/grab') },
		light_gm: {
			name: 'Lighting: grand master',
			options: [pctField('level', 'Level (%)', 100)],
			callback: ({ options }) => send('/light/gm', [Number(options.level) || 0]),
		},
		custom: {
			name: 'Send a ShowCue command',
			description: 'Any ShowCue OSC address, e.g. /cue/B06/start (see ShowCue › Show › Companion / OSC Commands)',
			options: [
				{ type: 'textinput', id: 'address', label: 'Address', default: '/go', useVariables: true },
				{ type: 'textinput', id: 'arg', label: 'Argument (optional)', default: '', useVariables: true },
			],
			callback: ({ options }) => {
				const a = String(options.address || '').trim()
				if (!a.startsWith('/')) return
				const arg = String(options.arg ?? '').trim()
				send(a, arg === '' ? [] : [isNaN(Number(arg)) ? arg : Number(arg)])
			},
		},
	}
}
