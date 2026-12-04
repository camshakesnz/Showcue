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
