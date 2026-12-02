import GLib from 'gi://GLib'


// Panel and preferences strings. GNOME Shell's gettext domain cannot switch
// languages inside a running session, so the extension ships its own tiny
// message table and rebuilds its UI when the language setting changes.
const MESSAGES: Record<string, Record<string, string>> = {
	zh: {
		'panel.summaryTotal': '总负载 {percent}%',
		'panel.threads': '{count} 线程',
		'panel.packageTemp': '封装温度',
		'panel.coreTemp': '核心温度',
		'panel.otherTemp': '其它温度',
		'panel.fan': '风扇',
		'panel.memory': '内存',
		'panel.load': '负载',
		'panel.powerPolicy': '电源策略',
		'panel.igpu': '核显',
		'panel.dgpu': '独显',
		'panel.gpuTemp': '显卡',
		'panel.diskTemp': '硬盘',
		'panel.wifiTemp': '无线',
		'panel.vram': '显存 {used}/{total} GiB',
		'panel.turboOn': '睿频开',
		'panel.turboOff': '睿频关',
		'panel.platform': '平台:{value}',
		'panel.copyAll': '复制全部',
		'panel.copied': '已复制 ✓',
		'panel.copyHint': '点击任意行复制',

		'governor.powersave': '节能',
		'governor.performance': '性能',
		'governor.schedutil': '调度',
		'governor.ondemand': '按需',
		'governor.conservative': '保守',
		'governor.userspace': '自定义',
		'governor.hardwareAuto': '硬件自动',
		'governor.performanceLocked': '性能锁定',

		'epp.performance': '性能优先',
		'epp.balancePerformance': '平衡(偏性能)',
		'epp.balancePower': '平衡(偏省电)',
		'epp.power': '省电优先',
		'epp.default': '固件默认',

		'platform.lowPower': '低功耗',
		'platform.quiet': '安静',
		'platform.balanced': '平衡',
		'platform.performance': '性能',
		'platform.balancedPerformance': '平衡(偏性能)',
		'platform.balancedPower': '平衡(偏省电)',
		'platform.custom': '自定义',

		'prefs.title': 'RunCat 设置',
		'prefs.general': '通用',
		'prefs.panelGroup': '悬浮信息面板',
		'prefs.panelGroupDescription': '把鼠标停在猫上即可查看系统状态',
		'prefs.showPanel': '显示悬浮面板',
		'prefs.showPanelSubtitle': '关闭后鼠标悬浮不再弹出信息面板',
		'prefs.sections': '面板内容',
		'prefs.sectionCpu': 'CPU（各核心使用率、频率、负载、电源策略）',
		'prefs.sectionMemory': '内存',
		'prefs.sectionGpu': '显卡',
		'prefs.sectionOther': '其他设备（温度、风扇）',
		'prefs.language': '语言',
		'prefs.languageAuto': '跟随系统',
		'prefs.languageZh': '中文',
		'prefs.languageEn': 'English',
		'prefs.characterGroup': '猫的行为',
		'prefs.displayingItems': '显示内容',
		'prefs.itemsCharacterAndPercentage': '角色和百分比',
		'prefs.itemsPercentageOnly': '仅百分比',
		'prefs.itemsCharacterOnly': '仅角色',
		'prefs.invertSpeed': '反转速度',
		'prefs.idleThreshold': '空闲阈值',
		'prefs.idleThresholdSubtitle': '仅在未反转速度时可用',
		'prefs.smoothSpeed': '平滑变速',
		'prefs.smoothSpeedSubtitle': '跑动速度平滑跟随 CPU 负载',
		'prefs.monitorGroup': '系统监视器',
		'prefs.customMonitor': '使用自定义系统监视器',
		'prefs.command': '命令',
		'prefs.resetGroup': '重置设置',
		'prefs.resetGroupDescription': '把所有 RunCat 设置恢复为默认值',
		'prefs.reset': '重置',
		'prefs.homepage': '访问主页',
		'prefs.about': '关于 RunCat',
		'prefs.aboutComments': '猫通过跑动速度告诉你 CPU 使用率',
		'prefs.website': '访问 RunCat 的 GitHub 页面',
	},
	en: {
		'panel.summaryTotal': 'Total {percent}%',
		'panel.threads': '{count} threads',
		'panel.packageTemp': 'Package temp',
		'panel.coreTemp': 'Core temps',
		'panel.otherTemp': 'Other temps',
		'panel.fan': 'Fan',
		'panel.memory': 'Memory',
		'panel.load': 'Load',
		'panel.powerPolicy': 'Power',
		'panel.igpu': 'iGPU',
		'panel.dgpu': 'dGPU',
		'panel.gpuTemp': 'GPU',
		'panel.diskTemp': 'Disk',
		'panel.wifiTemp': 'Wi-Fi',
		'panel.vram': 'VRAM {used}/{total} GiB',
		'panel.turboOn': 'Turbo on',
		'panel.turboOff': 'Turbo off',
		'panel.platform': 'Platform:{value}',
		'panel.copyAll': 'Copy all',
		'panel.copied': 'Copied ✓',
		'panel.copyHint': 'Click any row to copy',

		'governor.powersave': 'Power save',
		'governor.performance': 'Performance',
		'governor.schedutil': 'Schedutil',
		'governor.ondemand': 'On demand',
		'governor.conservative': 'Conservative',
		'governor.userspace': 'Userspace',
		'governor.hardwareAuto': 'Hardware auto',
		'governor.performanceLocked': 'Performance locked',

		'epp.performance': 'Performance',
		'epp.balancePerformance': 'Balance (performance)',
		'epp.balancePower': 'Balance (power)',
		'epp.power': 'Power saver',
		'epp.default': 'Firmware default',

		'platform.lowPower': 'Low power',
		'platform.quiet': 'Quiet',
		'platform.balanced': 'Balanced',
		'platform.performance': 'Performance',
		'platform.balancedPerformance': 'Balanced (performance)',
		'platform.balancedPower': 'Balanced (power)',
		'platform.custom': 'Custom',

		'prefs.title': 'RunCat Settings',
		'prefs.general': 'General',
		'prefs.panelGroup': 'Hover info panel',
		'prefs.panelGroupDescription': 'Hover the cat to see system status',
		'prefs.showPanel': 'Show hover panel',
		'prefs.showPanelSubtitle': 'When off, hovering the cat no longer opens the panel',
		'prefs.sections': 'Panel sections',
		'prefs.sectionCpu': 'CPU (per-core usage, frequency, load, power policy)',
		'prefs.sectionMemory': 'Memory',
		'prefs.sectionGpu': 'GPU',
		'prefs.sectionOther': 'Other devices (temperatures, fan)',
		'prefs.language': 'Language',
		'prefs.languageAuto': 'Follow system',
		'prefs.languageZh': '中文',
		'prefs.languageEn': 'English',
		'prefs.characterGroup': 'Character',
		'prefs.displayingItems': 'Displaying items',
		'prefs.itemsCharacterAndPercentage': 'Character and percentage',
		'prefs.itemsPercentageOnly': 'Percentage only',
		'prefs.itemsCharacterOnly': 'Character only',
		'prefs.invertSpeed': 'Invert speed',
		'prefs.idleThreshold': 'Idle threshold',
		'prefs.idleThresholdSubtitle': 'Available when speed is not inverted',
		'prefs.smoothSpeed': 'Smooth speed changes',
		'prefs.smoothSpeedSubtitle': 'Running speed adapts to CPU load gradually',
		'prefs.monitorGroup': 'System monitor',
		'prefs.customMonitor': 'Use a custom system monitor',
		'prefs.command': 'Command',
		'prefs.resetGroup': 'Reset preferences',
		'prefs.resetGroupDescription': 'Reset RunCat preferences to defaults',
		'prefs.reset': 'Reset',
		'prefs.homepage': 'Visit Homepage',
		'prefs.about': 'About RunCat',
		'prefs.aboutComments': 'The cat tells you the CPU usage by running speed',
		'prefs.website': 'Visit RunCat\'s GitHub page',
	},
}

export type Language = 'zh' | 'en'

export const LANGUAGE_VALUES = ['auto', 'zh', 'en'] as const

export type LanguageSetting = (typeof LANGUAGE_VALUES)[number]

let currentLanguage: Language = 'zh'

export function resolveLanguage(value: string): Language {
	if (value === 'zh' || value === 'en') {
		return value
	}

	const names = GLib.get_language_names()
	const preferred = (names[0] ?? 'en').toLowerCase()

	return preferred.startsWith('zh') ? 'zh' : 'en'
}

export function setLanguage(value: string): Language {
	currentLanguage = resolveLanguage(value)

	return currentLanguage
}

export function getLanguage(): Language {
	return currentLanguage
}

export function t(key: string, replacements: Record<string, string | number> | null = null): string {
	const template = MESSAGES[currentLanguage]?.[key] ?? MESSAGES.en[key] ?? key

	if (!replacements) {
		return template
	}

	return template.replace(
		/\{(\w+)\}/g,
		(match: string, name: string) => replacements[name] !== undefined ? String(replacements[name]) : match,
	)
}
