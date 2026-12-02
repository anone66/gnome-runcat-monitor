import Gio from 'gi://Gio'
import GLib from 'gi://GLib'
import { readNumber } from './system.js'


const DRM_ROOT = '/sys/class/drm'
const MAX_CARD_INDEX = 8

// 两次采样间隔过大（例如面板长时间没打开）时，RC6 差值失去意义，直接丢弃
const RC6_MAX_INTERVAL_MS = 5_000
const NVIDIA_REFRESH_INTERVAL_MS = 2_000
const NVIDIA_MAX_FAILURES = 3

const NVIDIA_QUERY_FIELDS = [
	'utilization.gpu',
	'memory.used',
	'memory.total',
	'temperature.gpu',
	'clocks.current.graphics',
	'power.draw',
].join(',')

export interface IntegratedGpuInfo {
	usage: number | null
	frequency: number | null
	maxFrequency: number | null
}

export interface DiscreteGpuInfo {
	usage: number
	memoryUsed: number | null
	memoryTotal: number | null
	temperature: number | null
	clock: number | null
	power: number | null
}

export interface GpuSnapshot {
	integrated: IntegratedGpuInfo | null
	discrete: DiscreteGpuInfo | null
}

interface IntegratedGpuPaths {
	frequencyPath: string
	maxFrequencyPath: string
	rc6Path: string
}

interface Rc6Sample {
	value: number
	time: number
}


function toNumber(value: string): number | null {
	const parsed = Number.parseFloat(value)

	return Number.isFinite(parsed) ? parsed : null
}

/**
 * 查找 Intel 核显（i915 驱动）在 sysfs 中的接口。
 * 没有 perf 权限时读不到 per-engine busy，这里用 RC6 驻留时间近似活跃度。
 */
function discoverIntegratedGpu(): IntegratedGpuPaths | null {
	for (let index = 0; index <= MAX_CARD_INDEX; index++) {
		const base = `${DRM_ROOT}/card${index}`
		const frequencyPath = `${base}/gt_cur_freq_mhz`
		const maxFrequencyPath = `${base}/gt_max_freq_mhz`
		const rc6Path = `${base}/gt/gt0/rc6_residency_ms`

		if (readNumber(frequencyPath) === null || readNumber(rc6Path) === null) {
			continue
		}

		return {
			frequencyPath,
			maxFrequencyPath,
			rc6Path,
		}
	}

	return null
}

function parseNvidiaOutput(output: string | null): DiscreteGpuInfo | null {
	const line = (output ?? '')
		.split('\n')
		.map(item => item.trim())
		.find(item => item !== '')

	if (!line) {
		return null
	}

	const [usage, memoryUsed, memoryTotal, temperature, clock, power] =
		line.split(',').map(field => toNumber(field.trim()))

	if (usage === null) {
		return null
	}

	return {
		usage: Math.min(Math.max(usage / 100, 0), 1),
		memoryUsed,
		memoryTotal,
		temperature,
		clock,
		power,
	}
}


export class GpuMonitor {
	private _integrated: IntegratedGpuPaths | null
	private _previousRc6: Rc6Sample | null = null

	private _nvidiaPath: string | null
	private _nvidiaUsable: boolean
	private _nvidiaData: DiscreteGpuInfo | null = null
	private _nvidiaInFlight = false
	private _nvidiaLastQuery = 0
	private _nvidiaFailures = 0

	constructor() {
		this._integrated = discoverIntegratedGpu()
		this._nvidiaPath = GLib.find_program_in_path('nvidia-smi')
		this._nvidiaUsable = this._nvidiaPath !== null &&
			GLib.file_test('/proc/driver/nvidia/version', GLib.FileTest.EXISTS)
	}

	sample(): GpuSnapshot {
		return {
			integrated: this._sampleIntegrated(),
			discrete: this._sampleDiscrete(),
		}
	}

	private _sampleIntegrated(): IntegratedGpuInfo | null {
		if (!this._integrated) {
			return null
		}

		const now = GLib.get_monotonic_time() / 1000
		const rc6 = readNumber(this._integrated.rc6Path)
		let usage: number | null = null

		if (rc6 !== null) {
			if (this._previousRc6 !== null) {
				const interval = now - this._previousRc6.time
				const idle = rc6 - this._previousRc6.value

				if (interval > 0 && interval <= RC6_MAX_INTERVAL_MS && idle >= 0) {
					usage = Math.min(Math.max(1 - idle / interval, 0), 1)
				}
			}

			this._previousRc6 = { value: rc6, time: now }
		}

		return {
			usage,
			frequency: readNumber(this._integrated.frequencyPath),
			maxFrequency: readNumber(this._integrated.maxFrequencyPath),
		}
	}

	private _sampleDiscrete(): DiscreteGpuInfo | null {
		if (!this._nvidiaUsable) {
			return null
		}

		const now = GLib.get_monotonic_time() / 1000

		if (!this._nvidiaInFlight && now - this._nvidiaLastQuery >= NVIDIA_REFRESH_INTERVAL_MS) {
			this._queryDiscrete(now)
		}

		return this._nvidiaData
	}

	private _queryDiscrete(now: number): void {
		this._nvidiaInFlight = true
		this._nvidiaLastQuery = now

		let process: Gio.Subprocess

		try {
			process = Gio.Subprocess.new(
				[this._nvidiaPath!, `--query-gpu=${NVIDIA_QUERY_FIELDS}`, '--format=csv,noheader,nounits'],
				Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
			)
		} catch (e: unknown) {
			this._nvidiaInFlight = false
			this._nvidiaUsable = false
			console.log(`RunCat: 无法启动 nvidia-smi (${e})`)

			return
		}

		process.communicate_utf8_async(null, null, (proc: Gio.Subprocess | null, result: Gio.AsyncResult) => {
			this._nvidiaInFlight = false

			try {
				if (!proc) {
					throw new Error('nvidia-smi 进程不可用')
				}

				const [, stdout] = proc.communicate_utf8_finish(result)
				const parsed = parseNvidiaOutput(stdout)

				if (parsed === null) {
					throw new Error('nvidia-smi 没有返回可用数据')
				}

				this._nvidiaData = parsed
				this._nvidiaFailures = 0
			} catch (e: unknown) {
				this._nvidiaFailures++

				if (this._nvidiaFailures >= NVIDIA_MAX_FAILURES) {
					this._nvidiaUsable = false
				}

				console.log(`RunCat: 读取独显状态失败 (${e})`)
			}
		})
	}
}
