import GLib from 'gi://GLib'
import { t } from '../i18n.js'


const CPU_ROOT = '/sys/devices/system/cpu'
const HWMON_ROOT = '/sys/class/hwmon'
const THERMAL_ROOT = '/sys/class/thermal'
const MAX_HWMON = 16
const MAX_TEMP_INDEX = 8
const MAX_THERMAL_ZONE = 24
const MAX_POLICIES = 64

// acpi-cpufreq 等传统调频器
const GOVERNOR_KEYS: Record<string, string> = {
	powersave: 'governor.powersave',
	performance: 'governor.performance',
	schedutil: 'governor.schedutil',
	ondemand: 'governor.ondemand',
	conservative: 'governor.conservative',
	userspace: 'governor.userspace',
}

// 开启 HWP 的 intel_pstate / amd-pstate 中，powersave 只是「交给硬件自动调频」，
// 并不等于节能档；真正决定能效偏好的是 EPP。
const HARDWARE_PSTATE_GOVERNOR_KEYS: Record<string, string> = {
	powersave: 'governor.hardwareAuto',
	performance: 'governor.performanceLocked',
}

const EPP_KEYS: Record<string, string> = {
	performance: 'epp.performance',
	balance_performance: 'epp.balancePerformance',
	balance_power: 'epp.balancePower',
	power: 'epp.power',
	default: 'epp.default',
}

const PLATFORM_PROFILE_KEYS: Record<string, string> = {
	low_power: 'platform.lowPower',
	quiet: 'platform.quiet',
	balanced: 'platform.balanced',
	performance: 'platform.performance',
	balanced_performance: 'platform.balancedPerformance',
	balanced_power: 'platform.balancedPower',
	custom: 'platform.custom',
}

const HARDWARE_PSTATE_DRIVERS = new Set(['intel_pstate', 'amd-pstate', 'amd-pstate-epp'])

const decoder = new TextDecoder('utf-8')

export interface CoreUsage {
	index: number
	usage: number
	frequency: number | null
}

export interface CoreTemperature {
	index: number
	celsius: number
}

export interface Temperatures {
	package: number | null
	cores: CoreTemperature[]
	nvme: number | null
	wifi: number | null
	gpu: number | null
	fanRpm: number | null
}

export interface MemoryInfo {
	usedGiB: number
	totalGiB: number
	percent: number
}

export interface PowerPolicy {
	driver: string | null
	governorLabel: string | null
	eppLabel: string | null
	turboEnabled: boolean | null
	platformProfile: string | null
	platformLabel: string | null
}

export interface SystemSnapshot {
	modelName: string
	threadCount: number
	cores: CoreUsage[]
	overallUsage: number
	averageFrequency: number | null
	temperatures: Temperatures
	memory: MemoryInfo | null
	loadAverage: number[]
	powerPolicy: PowerPolicy
}

interface CpuTimes {
	index: number
	active: number
	total: number
}

interface TemperatureSensor {
	chip: string
	label: string
	path: string
	divisor: number
}

interface SensorLayout {
	sensors: TemperatureSensor[]
	fanPath: string | null
}

interface TemperatureReading {
	chip: string
	label: string
	celsius: number
}

interface FreqPolicy {
	governor: string
	epp: string | null
	driver: string | null
}


/**
 * 读取 sysfs/procfs 中的纯文本文件，失败时返回 null。
 * 这些文件都很小，同步读取的开销在每次采样中可以忽略。
 */
export function readText(path: string): string | null {
	try {
		const [ok, bytes] = GLib.file_get_contents(path)

		return ok ? decoder.decode(bytes).trim() : null
	} catch {
		return null
	}
}

export function readNumber(path: string): number | null {
	const text = readText(path)

	if (text === null || text === '') {
		return null
	}

	const value = Number.parseFloat(text)

	return Number.isFinite(value) ? value : null
}

/** 解析 "0-7" / "0,2-3" 这类 CPU 列表 */
function parseCpuList(text: string): number {
	let count = 0

	for (const part of text.split(',')) {
		const [start, end] = part.split('-').map(n => Number.parseInt(n, 10))

		if (!Number.isFinite(start)) {
			continue
		}

		count += Number.isFinite(end) ? Math.max(end - start + 1, 0) : 1
	}

	return count
}

function getOnlineCpuCount(): number {
	const online = readText(`${CPU_ROOT}/online`)

	if (online !== null) {
		const count = parseCpuList(online)

		if (count > 0) {
			return count
		}
	}

	return 1
}

function getCpuModelName(): string {
	const info = readText('/proc/cpuinfo') ?? ''
	const line = info.split('\n').find(item => item.startsWith('model name'))
	const raw = line?.split(':').slice(1).join(':').trim() ?? ''

	if (raw === '') {
		return 'CPU'
	}

	const known = raw.match(/i[3579]-\d{3,5}[A-Za-z0-9]*/) ?? raw.match(/Ryzen \d+ \d{4}[A-Z]*/)

	if (known) {
		return known[0]
	}

	return raw
		.replace(/\((R|TM|C)\)/gi, '')
		.replace(/\s+/g, ' ')
		.replace(/ CPU /g, ' ')
		.trim()
}

function readCpuTimes(): CpuTimes[] {
	const text = readText('/proc/stat') ?? ''
	const cores: CpuTimes[] = []

	for (const line of text.split('\n')) {
		if (!/^cpu\d+\s/.test(line)) {
			continue
		}

		const [name, ...values] = line.trim().split(/\s+/)

		const [user, nice, system, idle, iowait, irq, softirq, steal] =
			values.map(value => Number.parseInt(value, 10) || 0)

		const active = user + nice + system + irq + softirq + steal
		const total = active + idle + iowait

		cores.push({
			index: Number.parseInt(name.slice(3), 10),
			active,
			total,
		})
	}

	return cores
}

function readCoreFrequency(index: number): number | null {
	const khz = readNumber(`${CPU_ROOT}/cpu${index}/cpufreq/scaling_cur_freq`)

	return khz === null ? null : khz / 1_000_000
}

/** 没有 cpufreq 时（例如虚拟机）退回到 /proc/cpuinfo 的 cpu MHz */
function readCpuinfoFrequencies(): number[] {
	const info = readText('/proc/cpuinfo') ?? ''
	const frequencies: number[] = []

	for (const line of info.split('\n')) {
		if (!line.startsWith('cpu MHz')) {
			continue
		}

		const value = Number.parseFloat(line.split(':').slice(1).join(':').trim())

		if (Number.isFinite(value)) {
			frequencies.push(value / 1000)
		}
	}

	return frequencies
}

function discoverTemperatureSensors(): SensorLayout {
	const sensors: TemperatureSensor[] = []
	let fanPath: string | null = null

	for (let hwmon = 0; hwmon < MAX_HWMON; hwmon++) {
		const base = `${HWMON_ROOT}/hwmon${hwmon}`
		const chip = readText(`${base}/name`)

		if (chip === null) {
			continue
		}

		for (let index = 1; index <= MAX_TEMP_INDEX; index++) {
			const inputPath = `${base}/temp${index}_input`

			if (readText(inputPath) === null) {
				continue
			}

			sensors.push({
				chip,
				label: readText(`${base}/temp${index}_label`) ?? chip,
				path: inputPath,
				divisor: 1000,
			})
		}

		if (fanPath === null && readText(`${base}/fan1_input`) !== null) {
			fanPath = `${base}/fan1_input`
		}
	}

	if (sensors.length === 0) {
		for (let zone = 0; zone < MAX_THERMAL_ZONE; zone++) {
			const base = `${THERMAL_ROOT}/thermal_zone${zone}`
			const type = readText(`${base}/type`)

			if (type === null || !/x86_pkg_temp|coretemp|cpu|soc/i.test(type)) {
				continue
			}

			if (readText(`${base}/temp`) === null) {
				continue
			}

			sensors.push({
				chip: 'thermal',
				label: type,
				path: `${base}/temp`,
				divisor: 1000,
			})
		}
	}

	return { sensors, fanPath }
}

function readTemperatures(layout: SensorLayout): { values: TemperatureReading[], fanRpm: number | null } {
	const values: TemperatureReading[] = []

	for (const sensor of layout.sensors) {
		const raw = readNumber(sensor.path)

		if (raw === null) {
			continue
		}

		const celsius = raw / sensor.divisor

		if (celsius < -20 || celsius > 150) {
			continue
		}

		values.push({
			chip: sensor.chip,
			label: sensor.label,
			celsius,
		})
	}

	const fanRpm = layout.fanPath === null ? null : readNumber(layout.fanPath)

	return { values, fanRpm }
}

function groupTemperatures(readings: { values: TemperatureReading[], fanRpm: number | null }): Temperatures {
	let packageTemperature: number | null = null
	let nvmeTemperature: number | null = null
	let wifiTemperature: number | null = null
	let gpuTemperature: number | null = null

	const coreTemperatures: CoreTemperature[] = []

	for (const { chip, label, celsius } of readings.values) {
		switch (chip) {
		case 'coretemp':
			if (/^package/i.test(label)) {
				packageTemperature ??= celsius
			} else if (/^core (\d+)$/i.test(label)) {
				coreTemperatures.push({
					index: Number.parseInt(label.match(/\d+/)?.[0] ?? '0', 10),
					celsius,
				})
			}

			break
		case 'nvme':
			if (/composite/i.test(label)) {
				nvmeTemperature ??= celsius
			}

			break
		case 'iwlwifi_1':
			wifiTemperature ??= celsius
			break
		case 'thinkpad':
			if (/^gpu$/i.test(label)) {
				gpuTemperature ??= celsius
			} else if (packageTemperature === null && /^(cpu|x86_pkg_temp)$/i.test(label)) {
				packageTemperature = celsius
			}

			break
		case 'thermal':
			packageTemperature ??= celsius
			break
		}
	}

	coreTemperatures.sort((a, b) => a.index - b.index)

	return {
		package: packageTemperature,
		cores: coreTemperatures,
		nvme: nvmeTemperature,
		wifi: wifiTemperature,
		gpu: gpuTemperature,
		fanRpm: readings.fanRpm !== null && readings.fanRpm > 0 ? readings.fanRpm : null,
	}
}

function readMemory(): MemoryInfo | null {
	const text = readText('/proc/meminfo') ?? ''

	const readKb = (key: string): number | null => {
		const match = text.match(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm'))

		return match ? Number.parseInt(match[1], 10) : null
	}

	const totalKb = readKb('MemTotal')
	const availableKb = readKb('MemAvailable')

	if (totalKb === null || availableKb === null || totalKb <= 0) {
		return null
	}

	const usedKb = Math.max(totalKb - availableKb, 0)

	return {
		usedGiB: usedKb / 1024 / 1024,
		totalGiB: totalKb / 1024 / 1024,
		percent: usedKb / totalKb,
	}
}

function readLoadAverage(): number[] {
	const text = readText('/proc/loadavg') ?? ''
	const [one = 0, five = 0, fifteen = 0] = text.split(' ').slice(0, 3).map(Number.parseFloat)

	return [one, five, fifteen]
}

/** 逐个 policy 读取调频配置：CPU0 可能离线，且不同核心簇的设置未必一致 */
function readFreqPolicies(): FreqPolicy[] {
	const policies: FreqPolicy[] = []

	for (let index = 0; index < MAX_POLICIES; index++) {
		const base = `${CPU_ROOT}/cpufreq/policy${index}`
		const governor = readText(`${base}/scaling_governor`)

		if (governor === null) {
			break
		}

		policies.push({
			governor,
			epp: readText(`${base}/energy_performance_preference`),
			driver: readText(`${base}/scaling_driver`),
		})
	}

	return policies
}

function readPlatformProfile(): string | null {
	const profile = readText('/sys/firmware/acpi/platform_profile')

	return profile === '' ? null : profile
}

function readTurboEnabled(): boolean | null {
	const noTurbo = readText(`${CPU_ROOT}/intel_pstate/no_turbo`)

	if (noTurbo === null) {
		return null
	}

	return noTurbo !== '1'
}

function formatGovernor(governors: string[], driver: string | null): string {
	const labels = governors.map((governor) => {
		const key = driver !== null && HARDWARE_PSTATE_DRIVERS.has(driver)
			? HARDWARE_PSTATE_GOVERNOR_KEYS[governor]
			: GOVERNOR_KEYS[governor]

		return key ? t(key) : governor
	})

	return [...new Set(labels)].join(' / ')
}

function formatEpp(epps: string[]): string {
	const labels = epps.map(epp => (EPP_KEYS[epp] ? t(EPP_KEYS[epp]) : epp))

	return [...new Set(labels)].join(' / ')
}

function readPowerPolicy(): PowerPolicy {
	const policies = readFreqPolicies()
	const driver = policies.find(policy => policy.driver)?.driver ?? null
	const governors = [...new Set(policies.map(policy => policy.governor))]
	const epps = [...new Set(policies.map(policy => policy.epp).filter((epp): epp is string => Boolean(epp)))]
	const platformProfile = readPlatformProfile()
	const platformKey = platformProfile === null ? null : PLATFORM_PROFILE_KEYS[platformProfile]

	return {
		driver,
		governorLabel: governors.length > 0 ? formatGovernor(governors, driver) : null,
		eppLabel: epps.length > 0 ? formatEpp(epps) : null,
		turboEnabled: readTurboEnabled(),
		platformProfile,
		platformLabel: platformKey ? t(platformKey) : platformProfile,
	}
}


/**
 * 采集当前系统状态快照：每个逻辑核心的使用率/频率、温度、内存、负载。
 * 使用率依赖两次采样之间的 /proc/stat 差值，因此实例需要长期存活。
 */
export class SystemMonitor {
	private _cpuCount: number
	private _modelName: string
	private _sensorLayout: SensorLayout
	private _previous: CpuTimes[]

	constructor() {
		this._cpuCount = getOnlineCpuCount()
		this._modelName = getCpuModelName()
		this._sensorLayout = discoverTemperatureSensors()
		this._previous = readCpuTimes()
	}

	sample(): SystemSnapshot {
		const current = readCpuTimes()
		const measuredFrequencies = current.map(core => readCoreFrequency(core.index))
		const needsFallback = measuredFrequencies.some(frequency => frequency === null)
		const cpuinfoFrequencies = needsFallback ? readCpuinfoFrequencies() : null

		const cores: CoreUsage[] = []
		let frequencySum = 0
		let frequencyCount = 0
		let activeDeltaSum = 0
		let totalDeltaSum = 0

		current.forEach((core, position) => {
			const previous = this._previous.find(item => item.index === core.index)
			const totalDelta = previous ? core.total - previous.total : 0
			const activeDelta = previous ? core.active - previous.active : 0

			let usage = 0

			if (totalDelta > 0 && activeDelta >= 0) {
				usage = Math.min(activeDelta / totalDelta, 1)
				activeDeltaSum += activeDelta
				totalDeltaSum += totalDelta
			}

			const frequency = measuredFrequencies[position] ?? cpuinfoFrequencies?.[position] ?? null

			if (frequency !== null) {
				frequencySum += frequency
				frequencyCount++
			}

			cores.push({
				index: core.index,
				usage,
				frequency,
			})
		})

		this._previous = current

		const temperatures = groupTemperatures(readTemperatures(this._sensorLayout))

		return {
			modelName: this._modelName,
			threadCount: this._cpuCount,
			cores,
			overallUsage: totalDeltaSum > 0 ? activeDeltaSum / totalDeltaSum : 0,
			averageFrequency: frequencyCount > 0 ? frequencySum / frequencyCount : null,
			temperatures,
			memory: readMemory(),
			loadAverage: readLoadAverage(),
			powerPolicy: readPowerPolicy(),
		}
	}
}
