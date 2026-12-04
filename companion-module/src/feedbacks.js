// Feedbacks: change a key's look from ShowCue's live state.
import { buttonChoices, cueChoices, listChoices } from './actions.js'

export const FEEDBACK_IDS = ['cue_running', 'button_active', 'paused', 'blackout', 'dmx', 'show_mode', 'standby_is', 'list_shown', 'remaining_below', 'connection', 'main_lost']

const ON = { color: 0x000000, bgcolor: 0xffc800 }

export function buildFeedbacks(self) {
	const st = () => self.state || {}
	const running = () => new Set(String(st().running || '').split('|').filter(Boolean))
	const cueChoicesNow = cueChoices(self)
	const buttons = buttonChoices(self)
	const lists = listChoices(self, false)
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
