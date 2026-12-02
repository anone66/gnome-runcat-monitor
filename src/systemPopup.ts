import Clutter from 'gi://Clutter'
import Gio from 'gi://Gio'
import GLib from 'gi://GLib'
import St from 'gi://St'

import { SettingsSchemaKeys } from './constants.js'
import { GpuMonitor } from './dataProviders/gpu.js'
import { SystemMonitor } from './dataProviders/system.js'
import { setLanguage, t } from './i18n.js'

import type { GpuSnapshot } from './dataProviders/gpu.js'
import type { MemoryInfo, PowerPolicy, SystemSnapshot, Temperatures } from './dataProviders/system.js'


export const REFRESH_INTERVAL_MS = 1_000

// 与 stylesheet.css 中 .runcat-bar 的 min-width 保持一致
const BAR_WIDTH = 92
const DIM_OPACITY = 160

const REBUILD_KEYS = [
	SettingsSchemaKeys.INFO_LANGUAGE,
	SettingsSchemaKeys.INFO_SECTIONS.CPU,
	SettingsSchemaKeys.INFO_SECTIONS.MEMORY,
	SettingsSchemaKeys.INFO_SECTIONS.GPU,
	SettingsSchemaKeys.INFO_SECTIONS.OTHER,
]

interface CoreCell {
	container: St.BoxLayout
	nameLabel: St.Label
	frequencyLabel: St.Label
	percentLabel: St.Label
	fill: St.Widget
	barWidth: number
	styleClass: string
}

interface KeyValueRow {
	row: St.BoxLayout
	keyLabel: St.Label
	valueLabel: St.Label
}

interface TemperatureRows {
	package?: KeyValueRow
	cores?: KeyValueRow
	others?: KeyValueRow
	fan?: KeyValueRow
}

interface Sections {
	cpu: boolean
	memory: boolean
	gpu: boolean
	other: boolean
}


function createLabel(text: string, styleClass: string): St.Label {
	return new St.Label({
		text,
		styleClass,
		yAlign: Clutter.ActorAlign.CENTER,
	})
}

/** 把标签放进一个占满剩余宽度、靠右对齐的容器里 */
function createEndAligned(label: St.Label): St.Bin {
	return new St.Bin({
		child: label,
		xExpand: true,
		xAlign: Clutter.ActorAlign.END,
		yAlign: Clutter.ActorAlign.CENTER,
	})
}

function createSeparator(): St.Widget {
	return new St.Widget({
		styleClass: 'runcat-popup__separator',
		xExpand: true,
		yExpand: false,
	})
}

function formatFrequency(gigahertz: number | null): string {
	if (gigahertz === null || !Number.isFinite(gigahertz)) {
		return '--'
	}

	if (gigahertz >= 1) {
		return `${gigahertz.toFixed(2)} GHz`
	}

	return `${Math.round(gigahertz * 1000)} MHz`
}

function formatTemperature(celsius: number | null): string | null {
	return celsius === null ? null : `${Math.round(celsius)} °C`
}


export default class SystemPopup {
	private _settings: Gio.Settings
	private _monitor: SystemMonitor
	private _gpuMonitor: GpuMonitor

	private _root: St.BoxLayout | null = null
	private _card: St.BoxLayout
	private _refreshTimeoutId: number | null = null
	private _copyFeedbackTimeoutId: number | null = null
	private _rebuildId: number | null = null
	private _settingsHandlerIds: number[] = []

	private _sections: Sections = { cpu: true, memory: true, gpu: true, other: true }
	private _coreCells: CoreCell[] = []
	private _temperatureRows: TemperatureRows = {}
	private _gpuRows: { integrated: KeyValueRow, discrete: KeyValueRow } | null = null
	private _leftColumn: St.BoxLayout | null = null
	private _rightColumn: St.BoxLayout | null = null

	private _modelLabel: St.Label | null = null
	private _threadsLabel: St.Label | null = null
	private _summaryLabel: St.Label | null = null
	private _memoryRow: KeyValueRow | null = null
	private _loadRow: KeyValueRow | null = null
	private _governorRow: KeyValueRow | null = null
	private _copyActionRow: St.BoxLayout | null = null
	private _copyActionLabel: St.Label | null = null
	private _copyHintLabel: St.Label | null = null

	constructor(settings: Gio.Settings) {
		this._settings = settings
		this._monitor = new SystemMonitor()
		this._gpuMonitor = new GpuMonitor()

		this._root = new St.BoxLayout({
			vertical: true,
			styleClass: 'popup-menu runcat-popup',
			reactive: true,
			trackHover: true,
			visible: false,
			xExpand: false,
			yExpand: false,
		})

		this._card = new St.BoxLayout({
			vertical: true,
			styleClass: 'popup-menu-content runcat-popup__card',
			reactive: false,
		})

		this._root.add_child(this._card)

		setLanguage(this._settings.get_string(SettingsSchemaKeys.INFO_LANGUAGE))
		this._build()

		for (const key of REBUILD_KEYS) {
			this._settingsHandlerIds.push(
				this._settings.connect(`changed::${key}`, () => this._scheduleRebuild()),
			)
		}
	}

	get actor(): St.BoxLayout | null {
		return this._root
	}

	destroy(): void {
		for (const handlerId of this._settingsHandlerIds) {
			this._settings.disconnect(handlerId)
		}

		this._settingsHandlerIds = []

		if (this._rebuildId !== null) {
			GLib.source_remove(this._rebuildId)
			this._rebuildId = null
		}

		if (this._copyFeedbackTimeoutId !== null) {
			GLib.source_remove(this._copyFeedbackTimeoutId)
			this._copyFeedbackTimeoutId = null
		}

		this.hide()
		this._root?.destroy()
		this._root = null
	}

	show(): void {
		if (!this._root) {
			return
		}

		this._refresh()
		this._root.show()

		if (this._refreshTimeoutId === null) {
			this._refreshTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_INTERVAL_MS, () => {
				if (!this._root) {
					this._refreshTimeoutId = null

					return GLib.SOURCE_REMOVE
				}

				this._refresh()

				return GLib.SOURCE_CONTINUE
			})
		}
	}

	hide(): void {
		if (this._refreshTimeoutId !== null) {
			GLib.source_remove(this._refreshTimeoutId)
			this._refreshTimeoutId = null
		}

		this._root?.hide()
	}

	private _scheduleRebuild(): void {
		if (this._rebuildId !== null) {
			return
		}

		this._rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
			this._rebuildId = null
			this._rebuild()

			return GLib.SOURCE_REMOVE
		})
	}

	private _rebuild(): void {
		if (!this._root) {
			return
		}

		// 语言或展示项变化后整套重建，避免残留旧文案
		setLanguage(this._settings.get_string(SettingsSchemaKeys.INFO_LANGUAGE))
		this._build()

		if (this._root.visible) {
			this._refresh()
		}
	}

	private _build(): void {
		for (const child of this._card.get_children()) {
			child.destroy()
		}

		this._coreCells = []
		this._temperatureRows = {}
		this._gpuRows = null
		this._memoryRow = null
		this._loadRow = null
		this._governorRow = null
		this._copyActionRow = null
		this._copyActionLabel = null
		this._copyHintLabel = null

		this._sections = {
			cpu: this._settings.get_boolean(SettingsSchemaKeys.INFO_SECTIONS.CPU),
			memory: this._settings.get_boolean(SettingsSchemaKeys.INFO_SECTIONS.MEMORY),
			gpu: this._settings.get_boolean(SettingsSchemaKeys.INFO_SECTIONS.GPU),
			other: this._settings.get_boolean(SettingsSchemaKeys.INFO_SECTIONS.OTHER),
		}

		this._buildHeader()

		const blocks: Array<() => void> = []

		if (this._sections.cpu) {
			blocks.push(() => this._buildCoreGrid())
		}

		if (this._sections.gpu) {
			blocks.push(() => this._buildGpu())
		}

		if (this._sections.other) {
			blocks.push(() => this._buildTemperatures())
		}

		if (this._sections.memory || this._sections.cpu) {
			blocks.push(() => this._buildFooter())
		}

		for (const build of blocks) {
			this._card.add_child(createSeparator())
			build()
		}

		this._card.add_child(createSeparator())
		this._buildCopyAction()
	}

	private _refresh(): void {
		if (!this._root) {
			return
		}

		const snapshot = this._monitor.sample()

		if (this._sections.cpu && this._coreCells.length !== snapshot.threadCount) {
			this._rebuildCoreGrid(snapshot.threadCount)
		}

		this._applySnapshot(snapshot)

		if (this._sections.gpu) {
			this._applyGpu(this._gpuMonitor.sample())
		}

		if (this._sections.other) {
			this._applyTemperatures(snapshot.temperatures)
		}
	}

	private _buildHeader(): void {
		const titleRow = new St.BoxLayout({
			vertical: false,
			styleClass: 'runcat-popup__title-row',
		})

		this._modelLabel = createLabel('CPU', 'runcat-popup__title')
		this._threadsLabel = createLabel('', 'runcat-popup__meta')
		this._threadsLabel.opacity = DIM_OPACITY

		titleRow.add_child(this._modelLabel)
		titleRow.add_child(createEndAligned(this._threadsLabel))
		this._card.add_child(titleRow)

		this._summaryLabel = null

		if (this._sections.cpu) {
			this._summaryLabel = createLabel('', 'runcat-popup__summary')
			this._summaryLabel.opacity = 200
			this._card.add_child(this._summaryLabel)
		}
	}

	private _buildCoreGrid(): void {
		const coreGrid = new St.BoxLayout({
			vertical: false,
			styleClass: 'runcat-popup__cores',
		})

		const leftColumn = new St.BoxLayout({ vertical: true, styleClass: 'runcat-popup__column', xExpand: true })
		const rightColumn = new St.BoxLayout({ vertical: true, styleClass: 'runcat-popup__column', xExpand: true })

		coreGrid.add_child(leftColumn)
		coreGrid.add_child(rightColumn)
		this._card.add_child(coreGrid)

		this._leftColumn = leftColumn
		this._rightColumn = rightColumn
	}

	private _rebuildCoreGrid(threadCount: number): void {
		this._coreCells = []

		for (const column of [this._leftColumn, this._rightColumn]) {
			if (!column) {
				continue
			}

			for (const child of column.get_children()) {
				child.destroy()
			}
		}

		for (let index = 0; index < threadCount; index++) {
			const cell = this._createCoreCell(index)

			this._coreCells.push(cell)

			const column = index % 2 === 0 ? this._leftColumn : this._rightColumn

			column?.add_child(cell.container)
		}
	}

	private _createCoreCell(index: number): CoreCell {
		const container = new St.BoxLayout({ vertical: true, styleClass: 'runcat-core' })

		const head = new St.BoxLayout({ vertical: false, styleClass: 'runcat-core__head' })
		const nameLabel = createLabel(`CPU${index}`, 'runcat-core__name')
		const frequencyLabel = createLabel('--', 'runcat-core__freq')

		frequencyLabel.opacity = 190
		head.add_child(nameLabel)
		head.add_child(createEndAligned(frequencyLabel))
		container.add_child(head)

		const barRow = new St.BoxLayout({ vertical: false, styleClass: 'runcat-core__bar' })

		const track = new St.BoxLayout({
			vertical: false,
			styleClass: 'runcat-bar',
			yAlign: Clutter.ActorAlign.CENTER,
		})

		const fill = new St.Widget({ styleClass: 'runcat-bar__fill' })
		const spacer = new St.Widget({ xExpand: true })

		track.add_child(fill)
		track.add_child(spacer)

		const percentLabel = createLabel('--', 'runcat-core__pct')

		percentLabel.opacity = 190
		barRow.add_child(track)
		barRow.add_child(createEndAligned(percentLabel))
		container.add_child(barRow)

		this._makeCopyable(container, () => `${nameLabel.text} ${percentLabel.text} ${frequencyLabel.text}`)

		return {
			container,
			nameLabel,
			frequencyLabel,
			percentLabel,
			fill,
			barWidth: 0,
			styleClass: 'runcat-bar__fill',
		}
	}

	private _buildGpu(): void {
		this._gpuRows = {
			integrated: this._createKeyValueRow(t('panel.igpu')),
			discrete: this._createKeyValueRow(t('panel.dgpu')),
		}

		this._gpuRows.integrated.row.visible = false
		this._gpuRows.discrete.row.visible = false
	}

	private _buildTemperatures(): void {
		this._temperatureRows.package = this._createKeyValueRow(t('panel.packageTemp'))
		this._temperatureRows.cores = this._createKeyValueRow(t('panel.coreTemp'))
		this._temperatureRows.others = this._createKeyValueRow(t('panel.otherTemp'))
		this._temperatureRows.fan = this._createKeyValueRow(t('panel.fan'))
	}

	private _createKeyValueRow(keyText: string): KeyValueRow {
		const row = new St.BoxLayout({
			vertical: false,
			styleClass: 'runcat-popup__row runcat-kv',
			xExpand: true,
		})

		const keyLabel = createLabel(keyText, 'runcat-kv__key')
		const valueLabel = createLabel('', 'runcat-kv__value')

		keyLabel.opacity = DIM_OPACITY
		row.add_child(keyLabel)
		row.add_child(createEndAligned(valueLabel))
		this._card.add_child(row)
		this._makeCopyable(row, () => `${keyLabel.text} ${valueLabel.text}`)

		return { row, keyLabel, valueLabel }
	}

	private _buildFooter(): void {
		this._memoryRow = this._sections.memory ? this._createKeyValueRow(t('panel.memory')) : null
		this._loadRow = this._sections.cpu ? this._createKeyValueRow(t('panel.load')) : null
		this._governorRow = this._sections.cpu ? this._createKeyValueRow(t('panel.powerPolicy')) : null
	}

	private _buildCopyAction(): void {
		const row = new St.BoxLayout({
			vertical: false,
			styleClass: 'runcat-copy-action',
			xExpand: true,
		})

		this._copyActionRow = row
		this._copyActionLabel = createLabel(t('panel.copyAll'), 'runcat-copy-action__label')
		this._copyHintLabel = createLabel(t('panel.copyHint'), 'runcat-copy-action__hint')
		this._copyHintLabel.opacity = DIM_OPACITY

		row.add_child(this._copyActionLabel)
		row.add_child(createEndAligned(this._copyHintLabel))
		this._card.add_child(row)

		this._makeCopyable(row, () => this._buildReport())
	}

	private _makeCopyable(actor: St.Widget, getText: () => string): void {
		actor.reactive = true
		actor.track_hover = true
		actor.add_style_class_name('runcat-copyable')
		actor.connect('button-release-event', (_widget: St.Widget, event: Clutter.Event) => {
			if (event.get_button() === Clutter.BUTTON_PRIMARY) {
				this._copy(getText())
			}

			return Clutter.EVENT_STOP
		})
	}

	private _copy(text: string): void {
		const content = text.trim()

		if (content === '') {
			return
		}

		St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, content)
		this._flashCopied()
	}

	private _flashCopied(): void {
		if (!this._copyActionRow || !this._copyActionLabel) {
			return
		}

		if (this._copyFeedbackTimeoutId !== null) {
			GLib.source_remove(this._copyFeedbackTimeoutId)
			this._copyFeedbackTimeoutId = null
		}

		this._copyActionLabel.text = t('panel.copied')
		this._copyActionRow.add_style_class_name('runcat-copy-action--done')

		this._copyFeedbackTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1600, () => {
			this._copyFeedbackTimeoutId = null

			if (this._copyActionLabel) {
				this._copyActionLabel.text = t('panel.copyAll')
			}

			this._copyActionRow?.remove_style_class_name('runcat-copy-action--done')

			return GLib.SOURCE_REMOVE
		})
	}

	private _buildReport(): string {
		const summary = this._summaryLabel?.text ? ` · ${this._summaryLabel.text}` : ''
		const lines = [`${this._modelLabel?.text ?? ''} (${this._threadsLabel?.text ?? ''})${summary}`]

		for (const cell of this._coreCells) {
			lines.push(`${cell.nameLabel.text} ${cell.percentLabel.text} ${cell.frequencyLabel.text}`)
		}

		const rows: Array<KeyValueRow | null | undefined> = [
			this._gpuRows?.integrated,
			this._gpuRows?.discrete,
			this._temperatureRows.package,
			this._temperatureRows.cores,
			this._temperatureRows.others,
			this._temperatureRows.fan,
			this._memoryRow,
			this._loadRow,
			this._governorRow,
		]

		for (const row of rows) {
			if (row?.row.visible && row.valueLabel.text) {
				lines.push(`${row.keyLabel.text} ${row.valueLabel.text}`)
			}
		}

		return lines.join('\n')
	}

	private _applySnapshot(snapshot: SystemSnapshot): void {
		if (!this._modelLabel || !this._threadsLabel) {
			return
		}

		this._modelLabel.text = snapshot.modelName
		this._threadsLabel.text = t('panel.threads', { count: snapshot.threadCount })

		if (this._summaryLabel) {
			const parts = [t('panel.summaryTotal', { percent: Math.round(snapshot.overallUsage * 100) })]

			if (snapshot.averageFrequency !== null) {
				parts.push(formatFrequency(snapshot.averageFrequency))
			}

			this._summaryLabel.text = parts.join(' · ')
		}

		if (this._sections.cpu) {
			snapshot.cores.forEach((core, position) => {
				const cell = this._coreCells[position]

				if (!cell) {
					return
				}

				cell.frequencyLabel.text = formatFrequency(core.frequency)
				cell.percentLabel.text = `${Math.round(core.usage * 100)}%`

				const barWidth = Math.round(BAR_WIDTH * core.usage)

				if (barWidth !== cell.barWidth) {
					cell.barWidth = barWidth
					cell.fill.set_style(`min-width: ${barWidth}px;`)
				}

				const severityClass = this._usageClass(core.usage)

				const styleClass = severityClass === null
					? 'runcat-bar__fill'
					: `runcat-bar__fill ${severityClass}`

				if (styleClass !== cell.styleClass) {
					cell.styleClass = styleClass
					cell.fill.set_style_class_name(styleClass)
				}
			})
		}

		this._applyMemory(snapshot.memory)
		this._applyLoad(snapshot.loadAverage)
		this._applyPowerPolicy(snapshot.powerPolicy)
	}

	private _usageClass(usage: number): string | null {
		if (usage >= 0.85) {
			return 'runcat-bar__fill--crit'
		}

		if (usage >= 0.6) {
			return 'runcat-bar__fill--warn'
		}

		return null
	}

	private _applyTemperatures(temperatures: Temperatures): void {
		if (!this._temperatureRows.package) {
			return
		}

		this._updateTemperatureRow(this._temperatureRows.package, formatTemperature(temperatures.package))

		const coreValues = temperatures.cores.map(core => Math.round(core.celsius))

		this._updateTemperatureRow(
			this._temperatureRows.cores ?? null,
			coreValues.length > 0 ? `${coreValues.join(' / ')} °C` : null,
		)

		const others: string[] = []

		if (temperatures.gpu !== null) {
			others.push(`${t('panel.gpuTemp')} ${formatTemperature(temperatures.gpu)}`)
		}

		if (temperatures.nvme !== null) {
			others.push(`${t('panel.diskTemp')} ${formatTemperature(temperatures.nvme)}`)
		}

		if (temperatures.wifi !== null) {
			others.push(`${t('panel.wifiTemp')} ${formatTemperature(temperatures.wifi)}`)
		}

		this._updateTemperatureRow(
			this._temperatureRows.others ?? null,
			others.length > 0 ? others.join(' · ') : null,
		)

		this._updateTemperatureRow(
			this._temperatureRows.fan ?? null,
			temperatures.fanRpm === null ? null : `${temperatures.fanRpm} RPM`,
		)
	}

	private _updateTemperatureRow(row: KeyValueRow | null, text: string | null): void {
		if (!row) {
			return
		}

		row.row.visible = text !== null

		if (text !== null) {
			row.valueLabel.text = text
		}
	}

	private _applyGpu(gpu: GpuSnapshot): void {
		if (!this._gpuRows) {
			return
		}

		const integrated = gpu.integrated

		if (integrated) {
			const parts: string[] = []

			if (integrated.usage !== null) {
				parts.push(`${Math.round(integrated.usage * 100)}%`)
			}

			if (integrated.frequency !== null) {
				parts.push(`${Math.round(integrated.frequency)} MHz`)
			}

			this._gpuRows.integrated.row.visible = parts.length > 0
			this._gpuRows.integrated.valueLabel.text = parts.join(' · ')
		} else {
			this._gpuRows.integrated.row.visible = false
		}

		const discrete = gpu.discrete

		if (discrete) {
			const parts: string[] = [`${Math.round(discrete.usage * 100)}%`]

			if (discrete.clock !== null) {
				parts.push(`${Math.round(discrete.clock)} MHz`)
			}

			if (discrete.temperature !== null) {
				parts.push(formatTemperature(discrete.temperature) ?? '')
			}

			if (discrete.power !== null) {
				parts.push(`${Math.round(discrete.power)} W`)
			}

			if (discrete.memoryTotal !== null && discrete.memoryUsed !== null) {
				parts.push(t('panel.vram', {
					used: (discrete.memoryUsed / 1024).toFixed(1),
					total: (discrete.memoryTotal / 1024).toFixed(1),
				}))
			}

			this._gpuRows.discrete.row.visible = true
			this._gpuRows.discrete.valueLabel.text = parts.join(' · ')
		} else {
			this._gpuRows.discrete.row.visible = false
		}
	}

	private _applyMemory(memory: MemoryInfo | null): void {
		if (!this._memoryRow) {
			return
		}

		if (!memory) {
			this._memoryRow.row.visible = false

			return
		}

		this._memoryRow.row.visible = true
		this._memoryRow.valueLabel.text =
			`${memory.usedGiB.toFixed(1)} / ${memory.totalGiB.toFixed(1)} GiB · ${Math.round(memory.percent * 100)}%`
	}

	private _applyLoad(loadAverage: number[]): void {
		if (!this._loadRow) {
			return
		}

		if (!loadAverage || loadAverage.every(value => !Number.isFinite(value))) {
			this._loadRow.row.visible = false

			return
		}

		this._loadRow.row.visible = true
		this._loadRow.valueLabel.text = loadAverage
			.map(value => value.toFixed(2))
			.join(' / ')
	}

	private _applyPowerPolicy(policy: PowerPolicy): void {
		if (!this._governorRow) {
			return
		}

		const parts: string[] = []

		if (policy.governorLabel) {
			parts.push(policy.governorLabel)
		}

		if (policy.eppLabel) {
			parts.push(policy.eppLabel)
		}

		if (policy.turboEnabled !== null) {
			parts.push(policy.turboEnabled ? t('panel.turboOn') : t('panel.turboOff'))
		}

		if (policy.platformLabel) {
			parts.push(t('panel.platform', { value: policy.platformLabel }))
		}

		this._governorRow.row.visible = parts.length > 0

		if (parts.length > 0) {
			this._governorRow.valueLabel.text = parts.join(' · ')
		}
	}
}
