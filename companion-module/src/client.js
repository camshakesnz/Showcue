// Connection to one ShowCue computer: newline-delimited JSON over TCP.
// Reconnects by itself and notices a dead connection within a few seconds.
import net from 'node:net'
import { EventEmitter } from 'node:events'

export class ShowCueClient extends EventEmitter {
	constructor(host, port) {
		super()
		this.host = host
		this.port = Number(port) || 53001
		this.sock = null
		this.connected = false
		this.stopped = false
		this.buf = ''
		this.lastData = 0
		this.retryTimer = null
		this.pingTimer = null
	}

	start() {
		this.stopped = false
		this.connect()
		this.pingTimer = setInterval(() => {
			if (!this.connected) return
			if (Date.now() - this.lastData > 8000) {
				// no reply to pings: the computer is gone or asleep
				this.sock?.destroy()
				return
			}
			this.write({ cmd: 'ping', t: Date.now() })
		}, 2000)
	}

	connect() {
		if (this.stopped || !this.host) return
		clearTimeout(this.retryTimer)
		const sock = net.connect({ host: this.host, port: this.port })
		this.sock = sock
		this.buf = ''
		sock.setNoDelay(true)
		sock.setKeepAlive(true, 3000)
		sock.setTimeout(4000, () => {
			if (!this.connected) sock.destroy()
		})
		sock.on('connect', () => {
			sock.setTimeout(0)
			this.connected = true
			this.lastData = Date.now()
			this.emit('status', true)
		})
		sock.on('data', (d) => {
			this.lastData = Date.now()
			this.buf += d.toString('utf8')
			let i
			while ((i = this.buf.indexOf('\n')) >= 0) {
				const line = this.buf.slice(0, i)
				this.buf = this.buf.slice(i + 1)
				if (!line.trim()) continue
				let msg
				try {
					msg = JSON.parse(line)
				} catch {
					continue
				}
				if (msg.type) this.emit(msg.type, msg)
			}
		})
		const down = (err) => {
			if (this.sock !== sock) return
			const was = this.connected
			this.connected = false
			this.sock = null
			if (was || err) this.emit('status', false, err ? err.code || err.message : null)
			if (!this.stopped) this.retryTimer = setTimeout(() => this.connect(), 2000)
		}
		sock.on('error', (err) => down(err))
		sock.on('close', () => down(null))
	}

	write(obj) {
		if (!this.connected || !this.sock) return false
		try {
			this.sock.write(JSON.stringify(obj) + '\n')
			return true
		} catch {
			return false
		}
	}

	// Send one ShowCue command (the same addresses as its OSC input).
	send(address, args = []) {
		return this.write({ cmd: 'osc', address, args })
	}

	stop() {
		this.stopped = true
		clearTimeout(this.retryTimer)
		clearInterval(this.pingTimer)
		if (this.sock) this.sock.destroy()
		this.sock = null
		this.connected = false
	}
}
