import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { ShowCueClient } from './client.js'
import { buildActions } from './actions.js'
import { buildFeedbacks, FEEDBACK_IDS } from './feedbacks.js'
import { buildVariables, variableValues } from './variables.js'
import { buildPresets } from './presets.js'
import { UpgradeScripts } from './upgrades.js'

export { UpgradeScripts }

export default class ShowCueInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		this.show = { title: '', lists: [], cues: [], buttons: [], groups: [], palettes: [], fx: [] }
		this.state = {}
		this.clients = []
		this.catalogKey = ''
		this.defsTimer = null
		this.fbTimer = null
		this.varsDefined = ''
	}

	async init(config) {
		this.config = config
		this.defineAll(true)
		this.connect()
	}

	async destroy() {
		for (const c of this.clients) c.stop()
		this.clients = []
		clearTimeout(this.defsTimer)
		clearTimeout(this.fbTimer)
	}

	async configUpdated(config) {
		this.config = config
		this.connect()
	}

	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Setup',
				value:
					'Enter the IP address of the computer running ShowCue (shown in ShowCue under Settings). ' +
					'If you run a backup machine, put its address in Backup – commands go to both, and the backup ignores them while it is following the main.',
			},
			{ type: 'textinput', id: 'host', label: 'ShowCue computer (IP address)', width: 6, default: '127.0.0.1' },
			{ type: 'number', id: 'port', label: 'Port', width: 3, default: 53001, min: 1, max: 65535 },
			{ type: 'textinput', id: 'backupHost', label: 'Backup computer (optional)', width: 6, default: '' },
			{ type: 'number', id: 'backupPort', label: 'Backup port', width: 3, default: 53001, min: 1, max: 65535 },
		]
	}

	// ---------- connections ----------
	connect() {
		for (const c of this.clients) c.stop()
		this.clients = []
		const host = String(this.config?.host || '').trim()
		if (!host) {
			this.updateStatus(InstanceStatus.BadConfig, 'Enter the ShowCue computer’s IP address')
			return
		}
		this.updateStatus(InstanceStatus.Connecting)
		const make = (h, p, role) => {
			const c = new ShowCueClient(h, p)
			c.role = role
			c.on('status', (up, err) => {
				if (!up && err) this.log('debug', `${role} ${h}: ${err}`)
				else this.log('info', `${role} ShowCue ${h} ${up ? 'connected' : 'disconnected'}`)
				this.updateConnectionStatus()
				this.scheduleFeedbacks()
			})
			c.on('hello', (m) => {
				c.hello = m
				this.updateConnectionStatus()
			})
			c.on('show', (m) => {
				if (c === this.source()) this.onShow(m)
				else c.lastShow = m
			})
			c.on('state', (m) => {
				c.state = m.full ? { ...m.values } : { ...(c.state || {}), ...m.values }
				if (c === this.source()) this.onState(m.full ? c.state : m.values, m.full)
			})
			c.start()
			return c
		}
		this.clients.push(make(host, this.config.port, 'Main'))
		const b = String(this.config?.backupHost || '').trim()
		if (b) this.clients.push(make(b, this.config.backupPort, 'Backup'))
	}

	// Feedback and variables come from the main while it's connected, otherwise from the backup.
	source() {
		return this.clients.find((c) => c.connected) || this.clients[0]
	}

	updateConnectionStatus() {
		const [main, backup] = this.clients
		const prev = this.activeSource
		const src = this.source()
		this.activeSource = src
		if (src && prev !== src && src.connected) {
			// switched machine: take its full state and show
			if (src.lastShow) this.onShow(src.lastShow)
			if (src.state) this.onState(src.state, true)
		}
		let text
		if (main?.connected) {
			this.updateStatus(InstanceStatus.Ok, backup ? (backup.connected ? 'Main and backup connected' : 'Backup not connected') : null)
			text = 'Main'
		} else if (backup?.connected) {
			this.updateStatus(InstanceStatus.UnknownWarning, 'Main not connected – using the backup')
			text = 'Backup only'
		} else {
			this.updateStatus(InstanceStatus.ConnectionFailure, `Can’t reach ShowCue at ${this.config.host}:${this.config.port}`)
			text = 'Disconnected'
		}
		this.setVariableValues({ connection: text })
	}

	send(address, args = []) {
		let sent = false
		for (const c of this.clients) sent = c.send(address, args) || sent
		if (!sent) this.log('warn', `Not connected to ShowCue – ${address} not sent`)
	}

	// ---------- data from ShowCue ----------
	onShow(show) {
		this.show = { title: show.title || '', lists: show.lists || [], cues: show.cues || [], buttons: show.buttons || [], groups: show.groups || [], palettes: show.palettes || [], fx: show.fx || [] }
		const key = JSON.stringify([this.show.lists, this.show.cues.map((c) => [c.id, c.number, c.name, c.list, c.top, c.manual, c.color]), this.show.buttons, this.show.groups, this.show.palettes, this.show.fx])
		if (key === this.catalogKey) return
		this.catalogKey = key
		// rebuild dropdowns, presets and variable list (debounced: a show load sends one update)
		clearTimeout(this.defsTimer)
		this.defsTimer = setTimeout(() => this.defineAll(false), 300)
	}

	onState(values, full) {
		if (full) this.state = { ...values }
		else Object.assign(this.state, values)
		this.setVariableValues(variableValues(this, full ? this.state : values))
		this.scheduleFeedbacks()
	}

	scheduleFeedbacks() {
		if (this.fbTimer) return
		this.fbTimer = setTimeout(() => {
			this.fbTimer = null
			this.checkFeedbacks(...FEEDBACK_IDS)
		}, 30)
	}

	defineAll(first) {
		this.setActionDefinitions(buildActions(this))
		this.setFeedbackDefinitions(buildFeedbacks(this))
		const vars = buildVariables(this)
		const vkey = Object.keys(vars).join(',')
		if (first || vkey !== this.varsDefined) {
			this.varsDefined = vkey
			this.setVariableDefinitions(vars)
			this.setVariableValues(variableValues(this, this.state))
		}
		const { structure, presets } = buildPresets(this)
		this.setPresetDefinitions(structure, presets)
		if (!first) this.checkFeedbacks(...FEEDBACK_IDS)
	}
}
