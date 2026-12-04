// Ready-made buttons. Rebuilt whenever the show's cue lists, cues or panel buttons change.
const WHITE = 0xffffff
const BLACK = 0x000000
const hex = (s, fallback) => {
	const m = /^#?([0-9a-f]{6})$/i.exec(String(s || ''))
	return m ? parseInt(m[1], 16) : fallback
}
// readable text on any background
const textOn = (bg) => (((bg >> 16) & 255) * 0.299 + ((bg >> 8) & 255) * 0.587 + (bg & 255) * 0.114 > 150 ? BLACK : WHITE)
const press = (actionId, options = {}) => [{ down: [{ actionId, options }], up: [] }]

export function buildPresets(self) {
	const v = (name) => `$(${self.label}:${name})`
	const presets = {}
	const add = (id, name, style, steps, feedbacks = []) => {
		presets[id] = { type: 'simple', name, style: { size: 'auto', color: WHITE, bgcolor: BLACK, ...style }, steps, feedbacks }
		return id
	}

	// ---- transport ----
	const transport = [
		add('go', 'GO', { text: `GO\\n${v('standby_number')}`, size: '18', bgcolor: 0x15803d }, press('go', { list: '__active__' }), [
			{ feedbackId: 'connection', options: { when: 'down' }, style: { bgcolor: 0x444444, color: 0x999999 } },
		]),
		add('standby', 'Standby cue', { text: `STBY ${v('standby_number')}\\n${v('standby_name')}`, size: '14', bgcolor: 0x1f2937 }, press('standby', { dir: 'next', list: '__active__' })),
		add('standby_prev', 'Standby previous', { text: '▲\\nPREV', size: '14', bgcolor: 0x262626 }, press('standby', { dir: 'previous', list: '__active__' })),
		add('standby_next', 'Standby next', { text: '▼\\nNEXT', size: '14', bgcolor: 0x262626 }, press('standby', { dir: 'next', list: '__active__' })),
		add('pause', 'Pause / resume', { text: 'PAUSE', size: '14', bgcolor: 0x3f3f46 }, press('pause', { mode: 'toggle' }), [
			{ feedbackId: 'paused', options: {}, style: { text: 'PAUSED', color: BLACK, bgcolor: 0xff9900 } },
		]),
		add('stop_all', 'Stop all', { text: 'STOP\\nALL', size: '14', bgcolor: 0x52525b }, press('stop_all')),
		add('panic', 'PANIC', { text: 'PANIC', size: '18', bgcolor: 0x991b1b }, press('panic')),
	]

	// ---- status ----
	const status = [
		add('countdown', 'Running cue countdown', { text: `${v('running_number')}\\n${v('remaining')}`, size: '18', bgcolor: BLACK }, [], [
			{ feedbackId: 'remaining_below', options: { seconds: 15 }, style: { color: WHITE, bgcolor: 0xcc0000 } },
		]),
		add('running', 'Running cue name', { text: `${v('running_name')}`, size: '14', bgcolor: BLACK }, []),
		add('notes', 'Standby notes', { text: `${v('standby_notes')}`, size: '7', color: 0xffc800, bgcolor: BLACK }, []),
		add('mode', 'Show / edit mode', { text: `${v('mode')}`, size: '14', bgcolor: 0x27272a }, [], [
			{ feedbackId: 'show_mode', options: {}, style: { text: 'SHOW\\nMODE', color: WHITE, bgcolor: 0x15803d } },
		]),
		add('connection', 'Connection', { text: `ShowCue\\n${v('connection')}`, size: '14', bgcolor: 0x15803d }, [], [
			{ feedbackId: 'connection', options: { when: 'down' }, style: { color: WHITE, bgcolor: 0xcc0000 } },
		]),
		add('link', 'Main / backup link', { text: `${v('link')}`, size: '7', bgcolor: 0x27272a }, [], [
			{ feedbackId: 'main_lost', options: {}, style: { text: 'MAIN\\nLOST', size: '18', color: WHITE, bgcolor: 0xcc0000 } },
		]),
	]

	// ---- clears & lighting ----
	const clears = [
		add('clear_audio', 'Clear audio', { text: 'CLEAR\\nAUDIO', size: '14', bgcolor: 0x1e3a8a }, press('clear', { what: 'clear-audio', fade: 2 })),
		add('clear_video', 'Clear video', { text: 'CLEAR\\nVIDEO', size: '14', bgcolor: 0x581c87 }, press('clear', { what: 'clear-video', fade: 1 })),
		add('clear_all', 'Clear audio and video', { text: 'CLEAR\\nALL', size: '14', bgcolor: 0x3b0764 }, press('clear', { what: 'clear-all', fade: 1 })),
		add('blackout', 'Blackout', { text: 'BLACK\\nOUT', size: '14', bgcolor: 0x262626 }, press('blackout', { mode: 'toggle' }), [
			{ feedbackId: 'blackout', options: {}, style: { color: WHITE, bgcolor: 0xcc0000 } },
		]),
		add('release_lights', 'Release lights', { text: 'RELEASE\\nLIGHTS', size: '14', bgcolor: 0x3f3f46 }, press('release_lights', { fade: 2 })),
		add('dmx', 'DMX output on/off', { text: 'DMX', size: '14', bgcolor: 0x3f3f46 }, press('dmx', { mode: 'toggle' }), [
			{ feedbackId: 'dmx', options: {}, style: { text: 'DMX\\nON', color: BLACK, bgcolor: 0x00c850 } },
		]),
	]

	const structure = [
		{ id: 'transport', name: 'Transport', description: 'GO, standby, pause, stop and panic', definitions: transport },
		{ id: 'status', name: 'Status', description: 'Countdown, standby notes, mode and connection displays', definitions: status },
		{ id: 'clears', name: 'Clear & lighting', definitions: clears },
	]

	// ---- the show's own button panel ----
	if (self.show.buttons.length) {
		structure.push({
			id: 'panel',
			name: 'Button panel',
			description: `The buttons from ShowCue’s button panel${self.show.title ? ' in “' + self.show.title + '”' : ''}`,
			definitions: self.show.buttons.map((b) => {
				const bg = hex(b.color, 0x23272f)
				return add(`panel_${b.index}`, `Panel ${b.index}: ${b.label}`, { text: b.label || `Button ${b.index}`, size: 'auto', color: textOn(bg), bgcolor: bg }, press('button', { button: b.index }), [
					{ feedbackId: 'button_active', options: { button: b.index }, style: { color: BLACK, bgcolor: 0xffc800 } },
				])
			}),
		})
	}

	// ---- cue lists ----
	if (self.show.lists.length > 1) {
		const defs = []
		for (const l of self.show.lists) {
			defs.push(
				add(`list_go_${l.id}`, `GO ${l.name}`, { text: `GO ${l.name}\\n${v(`list_${l.index}_standby`)}`, size: '14', bgcolor: 0x166534 }, press('go', { list: l.id })),
				add(`list_show_${l.id}`, `Show ${l.name}`, { text: `${l.name}`, size: '14', bgcolor: 0x27272a }, press('list_select', { list: l.id }), [
					{ feedbackId: 'list_shown', options: { list: l.id }, style: { color: BLACK, bgcolor: 0xffc800 } },
				]),
			)
		}
		structure.push({ id: 'lists', name: 'Cue lists', description: 'GO each list, or put it on screen', definitions: defs })
	}

	// ---- cues: button-only cues as toggles, then every numbered cue by list ----
	const top = self.show.cues.filter((c) => c.top && c.number)
	const manual = top.filter((c) => c.manual)
	if (manual.length) {
		structure.push({
			id: 'button_cues',
			name: 'Button-only cues',
			description: 'Cues GO skips (haze, house lights, holding slides…) – press to fire, press again to stop',
			definitions: manual.map((c) => {
				const bg = hex(c.color, 0x1d4ed8)
				return add(`cue_toggle_${c.id}`, `${c.number} ${c.name}`, { text: `${c.name || c.number}`, size: 'auto', color: textOn(bg), bgcolor: bg }, press('cue', { op: 'toggle', cue: c.number, fade: 1 }), [
					{ feedbackId: 'cue_running', options: { cue: c.number }, style: { color: BLACK, bgcolor: 0x00c850 } },
				])
			}),
		})
	}
	if (top.length) {
		const groups = []
		for (const l of self.show.lists) {
			const cues = top.filter((c) => c.list === l.id)
			if (!cues.length) continue
			groups.push({
				id: `cues_${l.id}`,
				type: 'simple',
				name: self.show.lists.length > 1 ? l.name : 'Cues',
				presets: cues.map((c) => {
					const bg = hex(c.color, 0x27272a)
					return add(`cue_fire_${c.id}`, `Fire ${c.number} ${c.name}`, { text: `${c.number}\\n${c.name}`, size: 'auto', color: textOn(bg), bgcolor: bg }, press('cue', { op: 'start', cue: c.number }), [
						{ feedbackId: 'cue_running', options: { cue: c.number }, style: { color: BLACK, bgcolor: 0x00c850 } },
						{ feedbackId: 'standby_is', options: { cue: c.number }, style: { color: BLACK, bgcolor: 0xffc800 } },
					])
				}),
			})
		}
		structure.push({ id: 'cues', name: 'Cues', description: 'Fire any cue directly (green while running, yellow when it’s on standby)', definitions: groups })
	}

	return { structure, presets }
}
