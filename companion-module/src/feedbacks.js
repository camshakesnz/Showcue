// Feedbacks: change a key's look from ShowCue's live state.
import { buttonChoices, cueChoices, listChoices, groupChoices } from './actions.js'

export const FEEDBACK_IDS = [
	'cue_running',
	'button_active',
	'paused',
	'blackout',
	'dmx',
	'show_mode',
	'standby_is',
	'list_shown',
	'remaining_below',
	'connection',
	'main_lost',
	'cue_disabled',
	'last_fired',
	'programmer_active',
	'parked',
	'blind',
	'group_selected',
	'editing_cue',
]

const ON = { color: 0x000000, bgcolor: 0xffc800 }

export function buildFeedbacks(self) {
	const st = () => self.state || {}
	const running = () => new Set(String(st().running || '').split('|').filter(Boolean))
	const cueChoicesNow = cueChoices(self)
	const buttons = buttonChoices(self)
	const lists = listChoices(self, false)
	const groups = groupChoices(self)
	return {
		cue_running: {
			type: 'boolean',
			name: 'Cue is running',
			description: 'While a cue with this number is playing',
			defaultStyle: { color: 0x000000, bgcolor: 0x00c850 },
			options: [{ type: 'dropdown', id: 'cue', label: 'Cue number', choices: cueChoicesNow, default: cueChoicesNow[0]?.id ?? '', allowCustom: true, minChoicesForSearch: 8 }],
			callback: (fb) => running().has(String(fb.options.cue)),
		},
		button_active: {
			type: 'boolean',
			name: 'Panel button is lit',
			description: 'Same as the button lighting up on ShowCue’s button panel (its cue running, blackout on…)',
			defaultStyle: ON,
			options: [{ type: 'dropdown', id: 'button', label: 'Button', choices: buttons, default: buttons[0].id, allowCustom: true }],
			callback: (fb) => st()[`button_${Number(fb.options.button)}`] === '1',
		},
		paused: { type: 'boolean', name: 'Paused', defaultStyle: { color: 0x000000, bgcolor: 0xff9900 }, options: [], callback: () => st().paused === '1' },
		blackout: { type: 'boolean', name: 'Lighting blackout is on', defaultStyle: { color: 0xffffff, bgcolor: 0xcc0000 }, options: [], callback: () => st().blackout === '1' },
		dmx: { type: 'boolean', name: 'DMX output is on', defaultStyle: { color: 0x000000, bgcolor: 0x00c850 }, options: [], callback: () => st().dmx === '1' },
		show_mode: { type: 'boolean', name: 'ShowCue is in Show mode', defaultStyle: { color: 0xffffff, bgcolor: 0x15803d }, options: [], callback: () => st().mode === 'show' },
		standby_is: {
			type: 'boolean',
			name: 'Standby is a cue',
			defaultStyle: ON,
			options: [{ type: 'dropdown', id: 'cue', label: 'Cue number', choices: cueChoicesNow, default: cueChoicesNow[0]?.id ?? '', allowCustom: true, minChoicesForSearch: 8 }],
			callback: (fb) => String(st().standby_number || '') === String(fb.options.cue),
		},
		list_shown: {
			type: 'boolean',
			name: 'Cue list is on screen',
			defaultStyle: ON,
			options: [{ type: 'dropdown', id: 'list', label: 'Cue list', choices: lists, default: lists[0].id }],
			callback: (fb) => st().list_id === fb.options.list,
		},
		remaining_below: {
			type: 'boolean',
			name: 'Running cue: time left below',
			description: 'For a countdown key that turns red near the end of a song or video',
			defaultStyle: { color: 0xffffff, bgcolor: 0xcc0000 },
			options: [{ type: 'number', id: 'seconds', label: 'Seconds', default: 15, min: 1, max: 600 }],
			callback: (fb) => {
				const s = Number(st().remaining_s)
				return String(st().remaining || '') !== '' && s > 0 && s <= Number(fb.options.seconds)
			},
		},
		connection: {
			type: 'boolean',
			name: 'Connection to ShowCue',
			defaultStyle: { color: 0xffffff, bgcolor: 0xcc0000 },
			options: [
				{
					type: 'dropdown',
					id: 'when',
					label: 'When',
					default: 'down',
					disableAutoExpression: true,
					choices: [
						{ id: 'down', label: 'Main is not connected' },
						{ id: 'none', label: 'Nothing is connected' },
						{ id: 'up', label: 'Main is connected' },
					],
				},
			],
			callback: (fb) => {
				const [main, backup] = self.clients
				if (fb.options.when === 'up') return !!main?.connected
				if (fb.options.when === 'none') return !main?.connected && !backup?.connected
				return !main?.connected
			},
		},
		cue_disabled: {
			type: 'boolean',
			name: 'Cue is disabled',
			description: 'For an enable/disable toggle key',
			defaultStyle: { color: 0x999999, bgcolor: 0x3f3f46 },
			options: [{ type: 'dropdown', id: 'cue', label: 'Cue number', choices: cueChoicesNow, default: cueChoicesNow[0]?.id ?? '', allowCustom: true, minChoicesForSearch: 8 }],
			callback: (fb) => String(st().disabled || '').split('|').includes(String(fb.options.cue)),
		},
		last_fired: {
			type: 'boolean',
			name: 'Cue was the last one fired',
			defaultStyle: { color: 0xffffff, bgcolor: 0x1d4ed8 },
			options: [{ type: 'dropdown', id: 'cue', label: 'Cue number', choices: cueChoicesNow, default: cueChoicesNow[0]?.id ?? '', allowCustom: true, minChoicesForSearch: 8 }],
			callback: (fb) => String(st().last_number || '') === String(fb.options.cue),
		},
		programmer_active: {
			type: 'boolean',
			name: 'Lighting: programmer has values',
			defaultStyle: { color: 0x000000, bgcolor: 0xffc800 },
			options: [],
			callback: () => Number(st().programmer_count) > 0,
		},
		parked: {
			type: 'boolean',
			name: 'Lighting: fixtures are parked',
			defaultStyle: { color: 0x000000, bgcolor: 0xff9900 },
			options: [],
			callback: () => Number(st().parked_count) > 0,
		},
		blind: { type: 'boolean', name: 'Lighting: Blind is on', defaultStyle: { color: 0xffffff, bgcolor: 0x1d4ed8 }, options: [], callback: () => st().blind === '1' },
		group_selected: {
			type: 'boolean',
			name: 'Lighting: group is selected',
			description: 'Exactly that group’s fixtures are selected',
			defaultStyle: ON,
			options: [{ type: 'dropdown', id: 'group', label: 'Group', choices: groups, default: groups[0].id, allowCustom: true }],
			callback: (fb) => String(st().sel_group || '') === String(fb.options.group),
		},
		editing_cue: {
			type: 'boolean',
			name: 'Lighting: a cue is being edited in the programmer',
			defaultStyle: { color: 0x000000, bgcolor: 0xffc800 },
			options: [],
			callback: () => String(st().editing_cue || '') !== '',
		},
		main_lost: {
			type: 'boolean',
			name: 'Backup reports MAIN LOST',
			description: 'The backup machine has lost contact with the main',
			defaultStyle: { color: 0xffffff, bgcolor: 0xcc0000 },
			options: [],
			callback: () => self.clients.some((c) => /LOST/.test(String((c.state || {}).link || ''))),
		},
	}
}
