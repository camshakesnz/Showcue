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

	// ---- lighting programming ----
	const prog = [
		add('light_record', 'Record', { text: 'REC', size: '18', bgcolor: 0x991b1b }, press('light_record', { to: 'auto', fade: 2 }), [
			{ feedbackId: 'editing_cue', options: {}, style: { text: `UPDATE\n${v('editing_cue')}`, size: '14', color: WHITE, bgcolor: 0xb45309 } },
		]),
		add('light_update', 'Update cue', { text: 'UPDATE', size: '14', bgcolor: 0x78350f }, press('light_update')),
		add('light_clear', 'Clear programmer', { text: 'CLEAR', size: '18', bgcolor: 0x3f3f46 }, press('light_clear', { how: 'console' }), [
			{ feedbackId: 'programmer_active', options: {}, style: { text: `CLEAR\n${v('programmer_count')}`, color: BLACK, bgcolor: 0xffc800 } },
		]),
		add('light_park', 'Park selected', { text: 'PARK', size: '18', bgcolor: 0x3f3f46 }, press('light_park', { op: 'park', level: 100 })),
		add('light_unpark', 'Unpark', { text: 'UNPARK', size: '14', bgcolor: 0x3f3f46 }, press('light_park', { op: 'unpark' }), [
			{ feedbackId: 'parked', options: {}, style: { text: `UNPARK\n${v('parked_count')}`, color: BLACK, bgcolor: 0xff9900 } },
		]),
		add('light_blind', 'Blind', { text: 'BLIND', size: '14', bgcolor: 0x262626 }, press('light_blind', { mode: 'toggle' }), [
			{ feedbackId: 'blind', options: {}, style: { text: 'BLIND\nON', color: WHITE, bgcolor: 0x1d4ed8 } },
		]),
		add('light_locate', 'Locate', { text: 'LOCATE', size: '14', bgcolor: 0x262626 }, press('light_locate')),
		add('light_grab', 'Grab from stage', { text: 'GRAB', size: '14', bgcolor: 0x262626 }, press('light_grab')),
		add('light_select_none', 'Select none', { text: 'SELECT\nNONE', size: '14', bgcolor: 0x262626 }, press('light_select', { which: 'none' })),
		add('light_sel_prev', 'Previous fixture', { text: '◀ FIX', size: '14', bgcolor: 0x262626 }, press('light_select', { which: 'previous' })),
		add('light_sel_next', 'Next fixture', { text: 'FIX ▶', size: '14', bgcolor: 0x262626 }, press('light_select', { which: 'next' })),
		add('light_filter_odd', 'Filter: odd', { text: 'ODD', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'odd' })),
		add('light_filter_even', 'Filter: even', { text: 'EVEN', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'even' })),
		add('light_filter_left', 'Filter: left', { text: 'LEFT', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'left' })),
		add('light_filter_right', 'Filter: right', { text: 'RIGHT', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'right' })),
		add('light_filter_invert', 'Filter: invert', { text: 'INVERT', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'invert' })),
		add('light_filter_back', 'Filter: back', { text: '↩ SEL', size: '14', bgcolor: 0x262626 }, press('light_select_filter', { filter: 'back' })),
		add('light_full', 'Selection to full', { text: 'FULL', size: '18', bgcolor: 0x525252 }, press('light_intensity', { level: 100 })),
		add('light_out', 'Selection out', { text: 'OUT', size: '18', bgcolor: 0x171717 }, press('light_intensity', { level: 0 })),
		add('light_selection', 'Selection display', { text: `${v('selection')}`, size: '7', bgcolor: BLACK }, []),
	]
	const groupKeys = (self.show.groups || []).map((g) =>
		add(`light_group_${g.id}`, `Select ${g.name}`, { text: g.name, size: 'auto', bgcolor: 0x1f2937 }, press('light_select_group', { group: g.id, add: false }), [
			{ feedbackId: 'group_selected', options: { group: g.id }, style: { color: BLACK, bgcolor: 0xffc800 } },
		]),
	)
	const palKeys = (self.show.palettes || []).map((p) => {
		const bg = p.kind === 'colour' ? 0x4a044e : p.kind === 'position' ? 0x083344 : p.kind === 'beam' ? 0x1e1b4b : 0x262626
		return add(`light_pal_${p.id}`, `${p.kind}: ${p.name}`, { text: p.name, size: 'auto', bgcolor: bg }, press('light_palette', { palette: p.id }))
	})
	const cueSwitches = self.show.cues
		.filter((c) => c.top && c.number)
		.slice(0, 64)
		.map((c) =>
			add(`cue_enable_${c.id}`, `Enable/disable ${c.number} ${c.name}`, { text: `${c.number}\n${c.name}`, size: 'auto', bgcolor: 0x166534 }, press('cue_enable', { op: 'toggle', cue: c.number }), [
				{ feedbackId: 'cue_disabled', options: { cue: c.number }, style: { text: `${c.number}\nOFF`, color: 0x999999, bgcolor: 0x3f3f46 } },
			]),
		)
	status.push(
		add('last_fired', 'Last cue fired', { text: `LAST\n${v('last_number')}\n${v('last_name')}`, size: '7', bgcolor: BLACK }, []),
	)
	transport.push(
		add('mode_toggle', 'Show / edit mode toggle', { text: 'EDIT', size: '14', bgcolor: 0x27272a }, press('mode', { mode: 'toggle' }), [
			{ feedbackId: 'show_mode', options: {}, style: { text: 'SHOW', color: WHITE, bgcolor: 0x15803d } },
		]),
		add('save', 'Save the show', { text: 'SAVE', size: '14', bgcolor: 0x1e3a8a }, press('save')),
	)

	const structure = [
		{ id: 'transport', name: 'Transport', description: 'GO, standby, pause, stop and panic', definitions: transport },
		{ id: 'status', name: 'Status', description: 'Countdown, standby notes, mode and connection displays', definitions: status },
		{ id: 'clears', name: 'Clear & lighting', definitions: clears },
		{ id: 'programming', name: 'Lighting programming', description: 'Record, update, clear, park, blind, locate and grab, with live status', definitions: prog },
	]
	if (groupKeys.length) structure.push({ id: 'light_groups', name: 'Lighting groups', description: 'Select a group (yellow while it’s the selection)', definitions: groupKeys })
	if (palKeys.length) structure.push({ id: 'light_palettes', name: 'Lighting palettes', description: 'Apply a palette to the selected fixtures', definitions: palKeys })
	if (cueSwitches.length) structure.push({ id: 'cue_enable', name: 'Enable / disable cues', description: 'Toggle a cue on or off in the list (grey while disabled)', definitions: cueSwitches })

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
