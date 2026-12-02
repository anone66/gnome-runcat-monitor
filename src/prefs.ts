import Adw from 'gi://Adw'
import Gio from 'gi://Gio'
import GLib from 'gi://GLib'
import Gtk from 'gi://Gtk'

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js'

import { SettingsSchemaKeys } from './constants.js'
import { LANGUAGE_VALUES, setLanguage, t } from './i18n.js'

import type { LanguageSetting } from './i18n.js'


const RESET_KEYS: string[] = [
	SettingsSchemaKeys.IDLE_THRESHOLD,
	SettingsSchemaKeys.INVERT_SPEED,
	SettingsSchemaKeys.SMOOTH_SPEED_CHANGES,
	SettingsSchemaKeys.DISPLAYING_ITEMS,
	SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.ENABLED,
	SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.COMMAND,
	SettingsSchemaKeys.INFO_PANEL_ENABLED,
	SettingsSchemaKeys.INFO_LANGUAGE,
	SettingsSchemaKeys.INFO_SECTIONS.CPU,
	SettingsSchemaKeys.INFO_SECTIONS.MEMORY,
	SettingsSchemaKeys.INFO_SECTIONS.GPU,
	SettingsSchemaKeys.INFO_SECTIONS.OTHER,
]

// eslint-disable-next-line no-underscore-dangle
Gio._promisify(Gtk.UriLauncher.prototype, 'launch', 'launch_finish')

export default class RunCatPreferences extends ExtensionPreferences {
	#window: Adw.PreferencesWindow | null = null
	#settings: Gio.Settings | null = null
	#page: Adw.PreferencesPage | null = null
	#menuButton: Gtk.MenuButton | null = null
	#languageHandlerId: number | null = null
	#rebuildId: number | null = null

	async fillPreferencesWindow(window: Adw.PreferencesWindow) {
		this.#window = window
		this.#settings = this.getSettings()

		setLanguage(this.#settings.get_string(SettingsSchemaKeys.INFO_LANGUAGE))
		window.title = t('prefs.title')

		this.#page = this.#buildPage()
		window.add(this.#page)

		this.#menuButton = new Gtk.MenuButton({
			icon_name: 'open-menu-symbolic',
			menu_model: this.#buildMenuModel(),
		})

		this.#menuButton.insert_action_group('prefs', this.#buildActions())
		this.#findHeaderBar()?.pack_end(this.#menuButton)

		this.#languageHandlerId = this.#settings.connect(
			`changed::${SettingsSchemaKeys.INFO_LANGUAGE}`,
			() => this.#scheduleRebuild(),
		)

		window.connect('close-request', () => {
			if (this.#languageHandlerId !== null) {
				this.#settings?.disconnect(this.#languageHandlerId)
				this.#languageHandlerId = null
			}

			if (this.#rebuildId !== null) {
				GLib.source_remove(this.#rebuildId)
				this.#rebuildId = null
			}

			this.#settings = null
			this.#page = null
			this.#menuButton = null
			this.#window = null
		})
	}

	#findHeaderBar(): Adw.HeaderBar | null {
		const stack: Array<Gtk.Widget | null> = [this.#window]

		let widget: Gtk.Widget | null | undefined

		while (stack.length > 0) {
			if (!(widget = stack.pop())) continue

			if (widget instanceof Adw.HeaderBar) {
				return widget
			}

			stack.push(
				widget.get_next_sibling(),
				widget.get_first_child(),
			)
		}

		return null
	}

	#buildMenuModel() {
		const menu = Gio.Menu.new()

		menu.append(t('prefs.homepage'), 'prefs.homepage')
		menu.append(t('prefs.about'), 'prefs.about')

		return menu
	}

	#buildActions() {
		const actions = Gio.SimpleActionGroup.new()

		const homepageAction = Gio.SimpleAction.new('homepage', null)

		homepageAction.connect(
			'activate',
			() => new Gtk.UriLauncher({ uri: this.metadata.url! })
				.launch(this.#window, null)
				.catch(console.error),
		)

		actions.add_action(homepageAction)

		const aboutAction = Gio.SimpleAction.new('about', null)

		aboutAction.connect('activate', () => this.#showAbout())
		actions.add_action(aboutAction)

		return actions
	}

	#showAbout() {
		const logo = Gtk.Image.new_from_file(`${this.path}/resources/se.kolesnikov.runcat.svg`)

		const aboutDialog = new Gtk.AboutDialog({
			program_name: 'GNOME RunCat',
			version: `${this.metadata.version}`,
			comments: t('prefs.aboutComments'),
			website: this.metadata.url,
			website_label: t('prefs.website'),
			authors: ['Sergei Kolesnikov https://kolesnikov.se/'],
			artists: ['Sergei Kolesnikov', 'Takuto Nakamura'],
			copyright: '© 2020-2026 Sergei Kolesnikov',
			license_type: Gtk.License.GPL_3_0,
			logo: logo.get_paintable(),
			transient_for: this.#window,
			modal: true,
		})

		aboutDialog.present()
	}

	#scheduleRebuild() {
		if (this.#rebuildId !== null) return

		this.#rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
			this.#rebuildId = null
			this.#rebuildPage()

			return GLib.SOURCE_REMOVE
		})
	}

	#rebuildPage() {
		if (!this.#window || !this.#settings) return

		setLanguage(this.#settings.get_string(SettingsSchemaKeys.INFO_LANGUAGE))
		this.#window.title = t('prefs.title')

		if (this.#page) {
			this.#window.remove(this.#page)
			this.#page = null
		}

		this.#page = this.#buildPage()
		this.#window.add(this.#page)

		this.#menuButton?.set_menu_model(this.#buildMenuModel())
	}

	#buildPage(): Adw.PreferencesPage {
		const page = new Adw.PreferencesPage({ title: t('prefs.general') })

		const panelGroup = new Adw.PreferencesGroup({
			title: t('prefs.panelGroup'),
			description: t('prefs.panelGroupDescription'),
		})

		const panelEnabledRow = new Adw.SwitchRow({
			title: t('prefs.showPanel'),
			subtitle: t('prefs.showPanelSubtitle'),
		})

		this.#settings!.bind(
			SettingsSchemaKeys.INFO_PANEL_ENABLED,
			panelEnabledRow,
			'active',
			Gio.SettingsBindFlags.DEFAULT,
		)

		panelGroup.add(panelEnabledRow)

		const languageRow = new Adw.ComboRow({
			title: t('prefs.language'),
			model: Gtk.StringList.new([
				t('prefs.languageAuto'),
				t('prefs.languageZh'),
				t('prefs.languageEn'),
			]),
		})

		const currentLanguage = this.#settings!.get_string(SettingsSchemaKeys.INFO_LANGUAGE)

		languageRow.selected = Math.max(0, LANGUAGE_VALUES.indexOf(currentLanguage as LanguageSetting))
		languageRow.connect('notify::selected', () => {
			const value = LANGUAGE_VALUES[languageRow.selected] ?? 'auto'

			if (value !== this.#settings!.get_string(SettingsSchemaKeys.INFO_LANGUAGE)) {
				this.#settings!.set_string(SettingsSchemaKeys.INFO_LANGUAGE, value)
			}
		})

		panelGroup.add(languageRow)
		page.add(panelGroup)

		const sectionsGroup = new Adw.PreferencesGroup({ title: t('prefs.sections') })

		const sectionRows: Array<[string, string]> = [
			[SettingsSchemaKeys.INFO_SECTIONS.CPU, t('prefs.sectionCpu')],
			[SettingsSchemaKeys.INFO_SECTIONS.MEMORY, t('prefs.sectionMemory')],
			[SettingsSchemaKeys.INFO_SECTIONS.GPU, t('prefs.sectionGpu')],
			[SettingsSchemaKeys.INFO_SECTIONS.OTHER, t('prefs.sectionOther')],
		]

		for (const [key, label] of sectionRows) {
			const row = new Adw.SwitchRow({ title: label })

			this.#settings!.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT)
			sectionsGroup.add(row)
		}

		this.#settings!.bind(
			SettingsSchemaKeys.INFO_PANEL_ENABLED,
			sectionsGroup,
			'sensitive',
			Gio.SettingsBindFlags.GET,
		)

		page.add(sectionsGroup)

		const characterGroup = new Adw.PreferencesGroup({ title: t('prefs.characterGroup') })

		const displayingItemsRow = new Adw.ComboRow({
			title: t('prefs.displayingItems'),
			model: Gtk.StringList.new([
				t('prefs.itemsCharacterAndPercentage'),
				t('prefs.itemsPercentageOnly'),
				t('prefs.itemsCharacterOnly'),
			]),
		})

		displayingItemsRow.selected = this.#settings!.get_enum(SettingsSchemaKeys.DISPLAYING_ITEMS)
		displayingItemsRow.connect('notify::selected', () => {
			this.#settings!.set_enum(SettingsSchemaKeys.DISPLAYING_ITEMS, displayingItemsRow.selected)
		})

		characterGroup.add(displayingItemsRow)

		const invertRow = new Adw.SwitchRow({ title: t('prefs.invertSpeed') })

		this.#settings!.bind(
			SettingsSchemaKeys.INVERT_SPEED,
			invertRow,
			'active',
			Gio.SettingsBindFlags.DEFAULT,
		)

		characterGroup.add(invertRow)

		const idleRow = new Adw.SpinRow({
			title: t('prefs.idleThreshold'),
			subtitle: t('prefs.idleThresholdSubtitle'),
			adjustment: new Gtk.Adjustment({
				lower: 0,
				upper: 100,
				step_increment: 1,
				page_increment: 10,
			}),
		})

		this.#settings!.bind(
			SettingsSchemaKeys.IDLE_THRESHOLD,
			idleRow,
			'value',
			Gio.SettingsBindFlags.DEFAULT,
		)

		this.#settings!.bind(
			SettingsSchemaKeys.INVERT_SPEED,
			idleRow,
			'sensitive',
			Gio.SettingsBindFlags.GET | Gio.SettingsBindFlags.INVERT_BOOLEAN,
		)

		characterGroup.add(idleRow)

		const smoothRow = new Adw.SwitchRow({
			title: t('prefs.smoothSpeed'),
			subtitle: t('prefs.smoothSpeedSubtitle'),
		})

		this.#settings!.bind(
			SettingsSchemaKeys.SMOOTH_SPEED_CHANGES,
			smoothRow,
			'active',
			Gio.SettingsBindFlags.DEFAULT,
		)

		characterGroup.add(smoothRow)

		page.add(characterGroup)

		const monitorGroup = new Adw.PreferencesGroup({ title: t('prefs.monitorGroup') })

		const monitorExpander = new Adw.ExpanderRow({
			title: t('prefs.customMonitor'),
			show_enable_switch: true,
		})

		const commandRow = new Adw.EntryRow({
			title: t('prefs.command'),
			show_apply_button: true,
		})

		this.#settings!.bind(
			SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.ENABLED,
			monitorExpander,
			'enable_expansion',
			Gio.SettingsBindFlags.DEFAULT,
		)

		this.#settings!.bind(
			SettingsSchemaKeys.CUSTOM_SYSTEM_MONITOR.COMMAND,
			commandRow,
			'text',
			Gio.SettingsBindFlags.DEFAULT,
		)

		monitorExpander.add_row(commandRow)
		monitorGroup.add(monitorExpander)
		page.add(monitorGroup)

		const resetGroup = new Adw.PreferencesGroup({
			title: t('prefs.resetGroup'),
			description: t('prefs.resetGroupDescription'),
		})

		const resetButton = new Gtk.Button({
			label: t('prefs.reset'),
			valign: Gtk.Align.CENTER,
		})

		resetButton.add_css_class('destructive-action')
		resetButton.connect('clicked', () => this.#resetSettings())
		resetGroup.set_header_suffix(resetButton)
		page.add(resetGroup)

		return page
	}

	#resetSettings() {
		for (const key of RESET_KEYS) {
			this.#settings!.reset(key)
		}
	}
}
