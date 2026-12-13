// Variables: ShowCue's live state as $(showcue:name) values.
const FIXED = {
	standby_number: 'Standby cue: number',
	standby_name: 'Standby cue: name',
	standby_notes: 'Standby cue: notes',
	running_number: 'Running cue: number',
	running_name: 'Running cue: name',
	remaining: 'Running cue: time left (-m:ss)',
	remaining_s: 'Running cue: seconds left',
	elapsed: 'Running cue: time played',
	progress: 'Running cue: percent played',
	running_count: 'Number of cues running',
	list: 'Cue list on screen',
	paused: 'Paused (1/0)',
	blackout: 'Blackout (1/0)',
	dmx: 'DMX output on (1/0)',
	mode: 'Mode (show/edit)',
	show: 'Show title',
	link: 'Main/backup link status',
	role: 'This ShowCue is main or backup',
	connection: 'Connection (Main / Backup only / Disconnected)',
	last_number: 'Last cue fired: number',
	last_name: 'Last cue fired: name',
	programmer_count: 'Lighting: fixtures in the programmer',
	parked_count: 'Lighting: fixtures parked',
	blind: 'Lighting: Blind on (1/0)',
	gm: 'Lighting: grand master (%)',
	selection_count: 'Lighting: fixtures selected',
	selection: 'Lighting: selection',
	editing_cue: 'Lighting: cue being edited',
}

export function buildVariables(self) {
	const defs = {}
	for (const [id, name] of Object.entries(FIXED)) defs[id] = { name }
	for (const b of self.show.buttons) {
		defs[`button_${b.index}`] = { name: `Panel button ${b.index} lit (1/0)` }
		defs[`button_${b.index}_label`] = { name: `Panel button ${b.index} label` }
	}
	self.show.lists.forEach((l) => {
		defs[`list_${l.index}_name`] = { name: `Cue list ${l.index} name` }
		defs[`list_${l.index}_standby`] = { name: `Cue list ${l.index} standby cue` }
	})
	return defs
}

// Map a set of state values from ShowCue onto variable values.
export function variableValues(self, values) {
	const out = {}
	for (const [k, v] of Object.entries(values || {})) {
		if (k in FIXED || /^button_\d+$/.test(k) || /^list_\d+_standby$/.test(k)) out[k] = v === undefined || v === null ? '' : String(v)
	}
	for (const b of self.show.buttons) out[`button_${b.index}_label`] = b.label || ''
	self.show.lists.forEach((l) => (out[`list_${l.index}_name`] = l.name))
	return out
}
