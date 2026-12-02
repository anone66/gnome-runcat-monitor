import Clutter from 'gi://Clutter'
import Gio from 'gi://Gio'
import GObject from 'gi://GObject'
import GLib from 'gi://GLib'
import St from 'gi://St'

import * as Main from 'resource:///org/gnome/shell/ui/main.js'
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js'
import { trySpawnCommandLine } from 'resource:///org/gnome/shell/misc/util.js'
import { type PopupMenu, PopupSeparatorMenuItem } from 'resource:///org/gnome/shell/ui/popupMenu.js'
import { type Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js'

import {
	LOG_PREFIX,
	SYSTEM_MONITOR_COMMAND,
	displayingItemNickToValue,
	SettingsSchemaKeys,
	ReactiveProperties,
} from './constants.js'

import { getAnimationCycleDurationMs, createAnimationTicker } from './math.js'
import { formatNumber, getSpritesPack } from './utils.js'

import createCpuGenerator, { MAX_CPU_UTILIZATION } from './dataProviders/cpu.js'
import SystemPopup from './systemPopup.js'

import type {
	DisplayingItems,
	CharacterState,
	RunCatIndicatorReactiveProperties,
	DisplayingItemNick,
	GObjectProperties,
} from './types'


const POPUP_SHOW_DELAY_MS = 220
const POPUP_HIDE_DELAY_MS = 160

// eslint-disable-next-line max-len
export default class RunCatIndicator extends PanelMenu.Button implements RunCatIndicatorReactiveProperties {
	declare menu: PopupMenu

	declare idleThreshold: number
	declare displayingItems: DisplayingItems
	declare isSpeedInverted: boolean
	declare isAnimationSmoothingEnabled: boolean

	declare cpuUsage: number
	declare currentSpriteFrame: Gio.Icon

	static {
		GObject.registerClass({
			Properties: {
				cpuUsage: GObject.ParamSpec.float(
					'cpuUsage',
					'CPU usage',
					'Latest CPU utilization in [0, 1], sampled every 3 seconds',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT, 0, 1, 0,
				),

				currentSpriteFrame: GObject.ParamSpec.object<Gio.Icon>(
					'currentSpriteFrame',
					'Current sprite frame',
					'Sprite currently displayed for the character state',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT, Gio.Icon,
				),

				displayingItems: GObject.ParamSpec.jsobject<DisplayingItems>(
					'displayingItems',
					'Displaying items',
					'Which elements to show: the character and/or the CPU percentage',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT,
				),

				isSpeedInverted: GObject.ParamSpec.boolean(
					'isSpeedInverted',
					'Invert speed',
					'When true, the animation speed is inverted and the character is always active',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT,
					false,
				),

				idleThreshold: GObject.ParamSpec.int(
					'idleThreshold',
					'Idle threshold',
					'CPU percentage below which the character is considered idle (0-100)',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT, 0, 100, 0,
				),

				isAnimationSmoothingEnabled: GObject.ParamSpec.boolean(
					'isAnimationSmoothingEnabled',
					'Smooth speed changes',
					'When true, running speed adapts to CPU load gradually',
					GObject.ParamFlags.READWRITE | GObject.ParamFlags.CONSTRUCT,
					true,
				),
			} satisfies GObjectProperties<RunCatIndicatorReactiveProperties>,
		}, this)
	}

	extension: Extension
	settings: Gio.Settings

	sprites: Record<CharacterState, Gio.Icon[]>

	animationTimeoutId: number | null = null
	refreshDataTimeoutId!: number
	displayingItemsHandlerId!: number

	popup: SystemPopup | null = null
	popupShowTimeoutId: number | null = null
	popupHideTimeoutId: number | null = null
	overviewShowingId: number | null = null
	infoPanelEnabledHandlerId: number | null = null

	constructor(extension: Extension) {
		super(0.5, 'RunCat', false)

		this.extension = extension
		this.settings = extension.getSettings()

		this.sprites = getSpritesPack(this.extension.path)

		this.initSettingsListeners()
		this.initDataRefreshSource()
		this.initUi()
		this.initPopupHover()
		this.initInfoPanelSettings()
	}

	get characterState(): CharacterState {
		if (this.isSpeedInverted) {
			return 'active'
		}

		return this.cpuUsage > this.idleThreshold / 100 ? 'active' : 'idle'
	}

	get frames(): Gio.Icon[] {
		return this.sprites[this.characterState]
	}

	get systemMonitorCommand() {
		const useCustomSystemMonitor = this.settings.get_boolean(SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.ENABLED)
		const customSystemMonitorCommand = this.settings.get_string(SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.COMMAND)

		return useCustomSystemMonitor ? customSystemMonitorCommand : SYSTEM_MONITOR_COMMAND
	}

	initDataRefreshSource() {
		const cpuDataProvider = createCpuGenerator()

		const refresh = () => {
			cpuDataProvider.next().then(
				({ value }) => { this.cpuUsage = value },
				(e: unknown) => console.error(`${LOG_PREFIX}: ${e}`),
			)

			return GLib.SOURCE_CONTINUE
		}

		this.refreshDataTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3_000, refresh)

		refresh()
	}

	initUi() {
		const box = new St.BoxLayout({
			styleClass: 'panel-status-menu-box runcat-menu',
		})

		const icon = new St.Icon({
			styleClass: 'system-status-icon runcat-menu__icon',
		})

		const label = new St.Label({
			text: '...',
			styleClass: 'runcat-menu__label',
			xExpand: true,
			yExpand: true,
			xAlign: Clutter.ActorAlign.FILL,
			yAlign: Clutter.ActorAlign.CENTER,
		})

		this.bind_property_full(
			ReactiveProperties.CPU_USAGE,
			label, 'text',
			GObject.BindingFlags.SYNC_CREATE,
			(_, usage: number) => [true, formatNumber(usage)],
			null,
		)

		this.bind_property_full(
			ReactiveProperties.DISPLAYING_ITEMS,
			label, 'visible',
			GObject.BindingFlags.SYNC_CREATE,
			(_, { percentage }: DisplayingItems) => [true, percentage],
			null,
		)

		this.bind_property(ReactiveProperties.CURRENT_SPRITE_FRAME, icon, 'gicon', GObject.BindingFlags.DEFAULT)

		this.bind_property_full(
			ReactiveProperties.DISPLAYING_ITEMS,
			icon, 'visible',
			GObject.BindingFlags.SYNC_CREATE,
			(_, { character }: DisplayingItems) => [true, character],
			null,
		)

		box.add_child(icon)
		box.add_child(label)

		this.add_child(box)

		this.initAnimation()

		this.menu.addAction(_('Open System Monitor'), () => {
			try {
				trySpawnCommandLine(this.systemMonitorCommand)
			} catch (e: unknown) {
				if (e instanceof Error) {
					Main.notifyError(_('Execution of “%s” failed').format(this.systemMonitorCommand), e.message)
				}

				console.error(e)
			}
		})

		this.menu.addMenuItem(new PopupSeparatorMenuItem())
		this.menu.addAction(_('Settings'), () => {
			try {
				this.extension.openPreferences()
			} catch (e: unknown) {
				if (e instanceof Error) {
					Main.notifyError(_('Failed to open extension settings'), e.message)
				}

				console.error(e)
			}
		})
	}

	initPopupHover() {
		this.connect('enter-event', () => {
			this.cancelPopupHide()
			this.schedulePopupShow()
		})

		this.connect('leave-event', () => {
			this.cancelPopupShow()
			this.schedulePopupHide()
		})

		this.menu.connect('open-state-changed', (_menu: PopupMenu, isOpen: boolean) => {
			if (isOpen) {
				this.hidePopup()
			}
		})

		this.overviewShowingId = Main.overview.connect('showing', () => this.hidePopup())
	}

	initInfoPanelSettings() {
		this.infoPanelEnabledHandlerId = this.settings.connect(
			`changed::${SettingsSchemaKeys.INFO_PANEL_ENABLED}`,
			() => {
				if (!this.settings.get_boolean(SettingsSchemaKeys.INFO_PANEL_ENABLED)) {
					this.hidePopup()
				}
			},
		)
	}

	cancelPopupShow() {
		if (this.popupShowTimeoutId !== null) {
			GLib.source_remove(this.popupShowTimeoutId)
			this.popupShowTimeoutId = null
		}
	}

	cancelPopupHide() {
		if (this.popupHideTimeoutId !== null) {
			GLib.source_remove(this.popupHideTimeoutId)
			this.popupHideTimeoutId = null
		}
	}

	schedulePopupShow() {
		if (!this.settings.get_boolean(SettingsSchemaKeys.INFO_PANEL_ENABLED)) {
			return
		}

		if (this.popupShowTimeoutId !== null || this.popup?.actor?.visible) {
			return
		}

		this.popupShowTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POPUP_SHOW_DELAY_MS, () => {
			this.popupShowTimeoutId = null
			this.showPopup()

			return GLib.SOURCE_REMOVE
		})
	}

	schedulePopupHide() {
		if (this.popupHideTimeoutId !== null) {
			return
		}

		this.popupHideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POPUP_HIDE_DELAY_MS, () => {
			this.popupHideTimeoutId = null

			// 指针已经移到面板上时不收起（允许跨过按钮与面板之间的小间隙）
			if (this.isPointerInsidePopup()) {
				return GLib.SOURCE_REMOVE
			}

			this.hidePopup()

			return GLib.SOURCE_REMOVE
		})
	}

	isPointerInsidePopup(): boolean {
		const actor = this.popup?.actor

		if (!actor?.visible) {
			return false
		}

		const [pointerX, pointerY] = global.get_pointer()
		const [actorX, actorY] = actor.get_transformed_position()
		const [actorWidth, actorHeight] = actor.get_transformed_size()

		return pointerX >= actorX && pointerX < actorX + actorWidth &&
			pointerY >= actorY && pointerY < actorY + actorHeight
	}

	ensurePopup(): SystemPopup {
		if (this.popup === null) {
			this.popup = new SystemPopup(this.settings)

			const actor = this.popup.actor

			if (actor) {
				Main.layoutManager.uiGroup.add_child(actor)
				Main.layoutManager.uiGroup.set_child_above_sibling(actor, null)

				// 指针移入面板时保持展开，移出后再收起
				actor.connect('enter-event', () => this.cancelPopupHide())
				actor.connect('leave-event', () => this.schedulePopupHide())
			}
		}

		return this.popup
	}

	showPopup() {
		if (this.menu.isOpen) {
			return
		}

		const popup = this.ensurePopup()

		popup.show()

		const actor = popup.actor

		if (!actor) {
			return
		}

		const [, popupWidth] = actor.get_preferred_width(-1)
		const [, popupHeight] = actor.get_preferred_height(popupWidth)
		const [buttonX, buttonY] = this.get_transformed_position()
		const [buttonWidth, buttonHeight] = this.get_transformed_size()
		const monitor = Main.layoutManager.findMonitorForActor(this)

		if (!monitor) {
			return
		}

		const margin = 8

		const x = Math.round(Math.min(
			Math.max(buttonX + buttonWidth / 2 - popupWidth / 2, monitor.x + margin),
			monitor.x + monitor.width - popupWidth - margin,
		))

		// 面板可能在屏幕底部（dash-to-panel），此时弹窗要翻到按钮上方
		const belowY = Math.round(buttonY + buttonHeight + 6)
		const aboveY = Math.round(buttonY - popupHeight - 6)
		const maxY = monitor.y + monitor.height - popupHeight - margin
		const y = belowY <= maxY ? belowY : Math.max(aboveY, monitor.y + margin)

		actor.set_position(x, y)
	}

	hidePopup() {
		this.cancelPopupShow()
		this.cancelPopupHide()
		this.popup?.hide()
	}

	initAnimation() {
		const ticker = createAnimationTicker()

		const showNextFrame = (): boolean => {
			const nowMs = GLib.get_monotonic_time() / 1_000
			const { index, nextDelayMs } = ticker.advanceTo(nowMs, this.frames.length)

			this.setCurrentSpriteFrame(this.frames[index])
			this.stopAnimation()

			this.animationTimeoutId = GLib.timeout_add(
				GLib.PRIORITY_DEFAULT,
				nextDelayMs,
				showNextFrame,
			)

			return GLib.SOURCE_REMOVE
		}

		const updateAnimationState = (immediate = false) => {
			const utilization = this.isSpeedInverted
				? MAX_CPU_UTILIZATION - this.cpuUsage
				: this.cpuUsage

			ticker.setTargetDuration(getAnimationCycleDurationMs(utilization), immediate)

			const shouldAnimate = this.displayingItems.character && this.frames.length > 1
			const shouldRestart = immediate || this.animationTimeoutId === null

			if (!shouldAnimate) {
				this.stopAnimation()
				this.setCurrentSpriteFrame(this.frames[0] ?? null)
			} else if (shouldRestart) {
				showNextFrame()
			}
		}

		for (const prop of [
			ReactiveProperties.CPU_USAGE,
			ReactiveProperties.IS_SPEED_INVERTED,
			ReactiveProperties.IDLE_THRESHOLD,
			ReactiveProperties.DISPLAYING_ITEMS,
			ReactiveProperties.IS_ANIMATION_SMOOTHING_ENABLED,
		]) {
			this.connect(
				`notify::${prop}`,
				() => updateAnimationState(
					!this.isAnimationSmoothingEnabled || prop === ReactiveProperties.IS_SPEED_INVERTED,
				),
			)
		}

		updateAnimationState()
	}

	setCurrentSpriteFrame(sprite: Gio.Icon) {
		if (sprite !== this.currentSpriteFrame) {
			this.currentSpriteFrame = sprite
		}
	}

	stopAnimation() {
		if (this.animationTimeoutId !== null) {
			GLib.source_remove(this.animationTimeoutId)
			this.animationTimeoutId = null
		}
	}

	initSettingsListeners() {
		this.settings.bind(
			SettingsSchemaKeys.INVERT_SPEED,
			this,
			ReactiveProperties.IS_SPEED_INVERTED,
			Gio.SettingsBindFlags.DEFAULT,
		)

		this.settings.bind(
			SettingsSchemaKeys.IDLE_THRESHOLD,
			this,
			ReactiveProperties.IDLE_THRESHOLD,
			Gio.SettingsBindFlags.DEFAULT,
		)

		this.settings.bind(
			SettingsSchemaKeys.SMOOTH_SPEED_CHANGES,
			this,
			ReactiveProperties.IS_ANIMATION_SMOOTHING_ENABLED,
			Gio.SettingsBindFlags.DEFAULT,
		)

		// TODO(gjs#397): replace the manual sync below with settings.bind_with_mapping
		// https://gitlab.gnome.org/GNOME/gjs/-/work_items/397
		// https://gitlab.gnome.org/fmuellner/gjs/-/commit/ce24aba9aa969b874533b4112bdda34dce2d6ea7
		//
		// this.settings.bind_with_mapping(
		//   gioSettingsKeys.DISPLAYING_ITEMS,
		//   this, gObjectPropertyNames.displayingItems,
		//   Gio.SettingsBindFlags.DEFAULT,
		//   (variant: GLib.Variant) => [true, displayingItemNickToValue[variant.unpack<DisplayingItemNick>()]],
		//   null
		// )

		const updateDisplayingItems = () => {
			const nick = this.settings.get_string(SettingsSchemaKeys.DISPLAYING_ITEMS) as DisplayingItemNick

			this.displayingItems = displayingItemNickToValue[nick]
		}

		this.displayingItemsHandlerId = this.settings.connect(
			`changed::${SettingsSchemaKeys.DISPLAYING_ITEMS}`,
			updateDisplayingItems,
		)

		updateDisplayingItems()
	}

	destroy() {
		GLib.source_remove(this.refreshDataTimeoutId)
		this.settings.disconnect(this.displayingItemsHandlerId)

		if (this.overviewShowingId !== null) {
			Main.overview.disconnect(this.overviewShowingId)
			this.overviewShowingId = null
		}

		if (this.infoPanelEnabledHandlerId !== null) {
			this.settings.disconnect(this.infoPanelEnabledHandlerId)
			this.infoPanelEnabledHandlerId = null
		}

		this.hidePopup()
		this.popup?.destroy()
		this.popup = null

		this.stopAnimation()

		super.destroy()
	}
}
