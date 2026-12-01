// 只读时逐个按遍 SDK 注册的全部快捷键（快捷键回归）的通用部分：表格（specs/editor/read-only-shortcuts.spec.ts，M2-P6 复核 F1、F2 之后）
// 与文字文档（specs/doc-editor/read-only.spec.ts，M6-P2 S5）共用。M6-P2 S5 从表格的 spec 原样挪来，只把守卫取消的命令改成参数：
// - 页面上记下每次按键（recordKeydowns）：核对按键确实到了 SDK 的派发；
// - 按页面的平台把快捷键归到组合（combosOf）：每个组合怎么按、可能派发什么、是否一定派发、绑着哪些守卫取消的命令；
// - 按下之后的核对（expectDispatched）与哨兵（sentinelOf）；
// - 页面上浮在编辑器之上的东西（surfaces）与关掉能关的通知（dismissNotifications）。
// 哪些弹出是允许的、怎么复位、内容怎么比，两类编辑器各自不同，留在各自的 spec 里
import type { Page } from '@playwright/test'
import type { ProbeCommand, ProbeShortcut } from './editor-probe.ts'
import type { KeyEventFields, UniverPlatform } from './keyboard.ts'
import { expect } from './fixtures.ts'
import { bindingOf, effectiveBinding, shortcutKeys, usesMacCtrl } from './keyboard.ts'

/**
 * 页面上记下的一次按键：SDK 换算绑定用到的字段，加上 SDK 派发之前先看的几样（ui 的 shortcut.service.ts 的 dispatch：
 * 组字中的、目标是工具栏里的命令或在菜单里的、目标不在 Univer 的容器里的，都不派发）
 */
export interface RecordedKeydown extends KeyEventFields {
  readonly isComposing: boolean
  /** 目标在编辑器的容器（EDITOR_SURFACE：Univer 挂载的根容器）里 */
  readonly inEditor: boolean
  /** 目标是工具栏里的命令（[data-u-command]）或在菜单（[role="menu"]）里 */
  readonly inCommandOrMenu: boolean
  /** 目标是什么：标签名、id 与 data-u-comp（失败信息与附件用） */
  readonly target: string
}

declare global {
  interface Window {
    /** 快捷键回归在页面上记下的按键（recordKeydowns）：每次按下之前清空 */
    __shortcutKeydowns?: RecordedKeydown[]
  }
}

/**
 * 在页面上记下每次 keydown 的 keyCode、修饰键与目标（作为初始化脚本，在页面的脚本之前装上）：SDK 的快捷键服务同样在 window 的
 * 捕获阶段监听（ui 的 fromGlobalEvent），同一处的监听按装上的先后调用，所以这里总是先拿到按键，SDK 怎么处理它都不影响记录。
 * surface 是编辑器的容器（EDITOR_SURFACE）
 */
export function recordKeydowns(surface: string): void {
  window.__shortcutKeydowns = []
  window.addEventListener('keydown', (event) => {
    const target = event.target instanceof Element ? event.target : null
    const part = target?.getAttribute('data-u-comp')
    window.__shortcutKeydowns?.push({
      keyCode: event.keyCode,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      isComposing: event.isComposing,
      inEditor: target !== null && document.querySelector(surface)?.contains(target) === true,
      inCommandOrMenu: target?.closest('[data-u-command], [role="menu"]') != null,
      target: target === null
        ? String(event.target)
        : `${target.tagName.toLowerCase()}${target.id === '' ? '' : `#${target.id}`}${part == null ? '' : `[data-u-comp="${part}"]`}`,
    })
  }, { capture: true })
}

/** 一个组合：这个页面上怎么按，绑在它上面的快捷键，以及按下时 SDK 会派发什么 */
export interface Combo {
  readonly binding: number
  readonly keys: string
  readonly items: readonly ProbeShortcut[]
  /** 绑在这个组合上的命令（去重） */
  readonly ids: readonly string[]
  /**
   * 按下时可能派发的命令：按 SDK 的顺序（优先级从高到低，同优先级按登记的先后）排到第一项没有前提条件的为止
   * （它的前提一定满足，排在它后面的轮不到）；没有这样一项时是全部
   */
  readonly candidates: readonly string[]
  /** 组合里有没有前提条件的快捷键：按下时 SDK 一定派发 */
  readonly mustDispatch: boolean
  /** 绑在这个组合上的、守卫取消的命令 */
  readonly guarded: readonly string[]
}

/** 不按的组合与原因（只有 SDK 在这个平台上本来就派发不到的那种） */
export interface Skipped {
  readonly binding: number
  readonly reason: string
  readonly ids: readonly string[]
}

/** 同一个组合上的几项按 SDK 的顺序排：优先级从高到低；同优先级保持登记的先后（探针给出的就是快捷键服务里的顺序，排序是稳定的） */
function dispatchOrder(items: readonly ProbeShortcut[]): ProbeShortcut[] {
  return [...items].sort((a, b) => b.priority - a.priority)
}

function comboOf(binding: number, keys: string, items: readonly ProbeShortcut[], guardedCommands: readonly string[]): Combo {
  const ordered = dispatchOrder(items)
  const firstUnconditional = ordered.findIndex(item => !item.conditional)
  const reachable = firstUnconditional === -1 ? ordered : ordered.slice(0, firstUnconditional + 1)
  const ids = [...new Set(items.map(item => item.id))]
  return {
    binding,
    keys,
    items,
    ids,
    candidates: [...new Set(reachable.map(item => item.id))],
    mustDispatch: firstUnconditional !== -1,
    guarded: ids.filter(id => guardedCommands.includes(id)),
  }
}

/**
 * 按页面的平台把快捷键归到组合（同一个组合上的几项只会派发其一）。unknown 是回归不知道怎么按的组合（用例因此失败），
 * skipped 是 SDK 在这个平台上本来就派发不到的组合。guardedCommands 是守卫取消的命令（各编辑器的只读守卫与入口守卫）
 */
export function combosOf(shortcuts: readonly ProbeShortcut[], platform: UniverPlatform, guardedCommands: readonly string[]): { readonly combos: Combo[], readonly skipped: Skipped[], readonly unknown: string[] } {
  const byBinding = new Map<number, ProbeShortcut[]>()
  for (const item of shortcuts) {
    const binding = effectiveBinding(item, platform)
    if (binding !== undefined)
      byBinding.set(binding, [...byBinding.get(binding) ?? [], item])
  }
  const combos: Combo[] = []
  const skipped: Skipped[] = []
  const unknown: string[] = []
  for (const [binding, items] of [...byBinding].sort(([a], [b]) => a - b)) {
    const keys = shortcutKeys(binding, platform)
    const ids = [...new Set(items.map(item => item.id))]
    if ('keys' in keys)
      combos.push(comboOf(binding, keys.keys, items, guardedCommands))
    else if ('unreachable' in keys)
      skipped.push({ binding, reason: keys.unreachable, ids })
    else
      unknown.push(`${keys.unknown}：${ids.join('、')}`)
  }
  return { combos, skipped, unknown }
}

/**
 * 不按的组合只能是 SDK 在这个平台上本来就派发不到的（第二次复验 G5）：苹果的平台上一个都没有（MAC_CTRL 由 Control 键得出，照样按）；
 * 别的平台上只能是带 MAC_CTRL 的绑定（support/keyboard.ts 的 shortcutKeys 只为它们给出 unreachable，这里防它以后多出别的理由）
 */
export function expectSkippedOnlyUnreachable(skipped: readonly Skipped[], platform: UniverPlatform): void {
  if (platform.isMac)
    expect(skipped, '苹果的平台上每个组合都按得出来，不应该有不按的').toEqual([])
  else
    expect(skipped.filter(item => !usesMacCtrl(item.binding)), '非苹果的平台上不按的只能是带 MAC_CTRL 的绑定').toEqual([])
}

/** 命令日志里的一条执行前的记录，写成"命令"或"命令（取消）" */
export function attemptOf(command: ProbeCommand | undefined): string {
  return command === undefined ? '（没有派发）' : `${command.id}${command.canceled ? '（取消）' : ''}`
}

/** 一次按键写成"keyCode 与按着的修饰键" */
function describeKeydown(event: KeyEventFields | undefined): string {
  if (event === undefined)
    return '（没有收到按键）'
  const modifiers = (['metaKey', 'ctrlKey', 'shiftKey', 'altKey'] as const).filter(key => event[key])
  return `keyCode ${event.keyCode}${modifiers.length === 0 ? '' : `，${modifiers.join('、')}`}`
}

/** 按下一个组合之后看到的：这次的按键与 mark 之后的命令日志 */
export interface PressObservation {
  readonly keydowns: readonly RecordedKeydown[]
  readonly commands: readonly ProbeCommand[]
}

/**
 * 确实按到了 SDK（M2-P6 复验 N1、第二次复验 G4、G6）。pressed 是这次按下的最后一个 keydown（前面的是修饰键自己）：
 * - 它按 SDK 的规则换算出的绑定就是这个组合的；
 * - 它到得了 SDK 的派发：目标在编辑器的容器里、不在组字中、不是工具栏里的命令也不在菜单里（SDK 放过的按键什么都不派发）；
 * - dispatched 是按下之后第一条绑在这个组合上的命令（执行前的记录）。组合里有没有前提条件的快捷键：一定派发，而且是 candidates 之一
 *   （没有派发与派发了排在后面的，是两种不同的问题，分开报）；绑着守卫取消的命令：派发的是它，而且被取消（这几条核对 SDK 与页面对平台的
 *   判断一致：按错了平台，SDK 换算出的是别的绑定）；
 * - 守卫取消的命令（guardedCommands）一条都没有执行（被取消的命令只有执行前的记录）
 */
export function expectDispatched(combo: Combo, platform: UniverPlatform, observed: PressObservation, dispatched: ProbeCommand | undefined, guardedCommands: readonly string[]): void {
  const pressed = observed.keydowns.at(-1)
  expect(pressed === undefined ? '（没有收到按键）' : bindingOf(pressed, platform), `${combo.keys}：浏览器收到的按键（${describeKeydown(pressed)}）换算成这个组合的绑定`).toBe(combo.binding)
  expect(
    pressed === undefined ? '（没有收到按键）' : { inEditor: pressed.inEditor, isComposing: pressed.isComposing, inCommandOrMenu: pressed.inCommandOrMenu },
    `${combo.keys}：按键的目标（${pressed?.target ?? '没有收到按键'}）在编辑器的容器里、不在组字中、不是工具栏里的命令也不在菜单里：SDK 只派发这样的按键，否则这个组合等于没按`,
  ).toEqual({ inEditor: true, isComposing: false, inCommandOrMenu: false })
  if (combo.mustDispatch) {
    expect(dispatched, `${combo.keys}：组合里有没有前提条件的快捷键，SDK 一定派发；命令日志里没有绑在这个组合上的命令，说明按键没有到 SDK 的派发：键名或修饰键与 SDK 的判断不一致，或者 SDK 这时不派发快捷键（forceEscape、forceDisable 这类页面上看不见的状态）`).toBeDefined()
    expect(combo.candidates, `${combo.keys}：派发的 ${attemptOf(dispatched)} 绑在这个组合上，却排在第一项没有前提条件的快捷键之后：回归推算的派发顺序（优先级从高到低、同优先级按登记的先后）与 SDK 不一致，或者这条命令是别处执行的`).toContain(dispatched?.id)
  }
  if (combo.guarded.length > 0)
    expect(combo.guarded.map(id => `${id}（取消）`), `${combo.keys}：绑着守卫取消的命令，按下之后派发的是它、而且被守卫（只读守卫或入口守卫）取消`).toContain(attemptOf(dispatched))
  const executedGuarded = observed.commands.filter(command => command.phase === 'executed' && guardedCommands.includes(command.id)).map(command => command.id)
  expect(executedGuarded, `${combo.keys}：守卫取消的命令不应该执行`).toEqual([])
}

/**
 * 哨兵（第二次复验 G4）：扫完之后再按一次的组合，取最后一个含无条件项的（一定派发）。SDK 放过按键的另两种状态（forceEscape、
 * forceDisable）页面上看不见，排在它之后、没有派发的组合只核对得到"目标在容器里"，哨兵核对扫完时 SDK 仍在派发
 */
export function sentinelOf(combos: readonly Combo[]): Combo {
  const sentinel = combos.findLast(combo => combo.mustDispatch)
  if (sentinel === undefined)
    throw new Error('没有含无条件项的组合，扫完之后没有可作哨兵的组合：核对"SDK 扫完时仍在派发"的办法要另想')
  return sentinel
}

/**
 * SDK 的通知与消息（ui 的 views/notification/Notification.tsx、design 的 Message，都是 sonner 的 toast）：只是提示
 * （例如没有剪贴板权限时复制失败，"无法访问剪贴板"；文字文档只读时被拒绝的提示），不是编辑的入口，记进附件。通知在右上角、可以关，
 * 复位时关掉（表格：它盖住列标，整列选中的复位点不中）；消息在上方居中、不能关，到不了画布
 */
export const TOAST = '[data-sonner-toast]'

/**
 * 页面上浮在编辑器之上的东西：对话框（名称、正文的开头与里面的输入框和按钮）、菜单与列表、展开的侧栏（它的标题）、
 * 对话框与侧栏之外看得见的界面部件，以及通知与消息（只记下，不核对）
 */
export interface Surfaces {
  readonly dialogs: readonly { readonly name: string, readonly text: string, readonly controls: readonly string[] }[]
  readonly menus: readonly string[]
  /** 展开的侧栏的标题；没有展开时是 null */
  readonly sidebar: string | null
  readonly parts: readonly string[]
  readonly toasts: readonly string[]
}

export async function surfaces(page: Page): Promise<Surfaces> {
  return page.evaluate((toast) => {
    const visible = (element: Element): boolean => element.checkVisibility()
    const nameOf = (element: Element): string => {
      const labelledBy = element.getAttribute('aria-labelledby')
      const label = labelledBy?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim()
      return label !== undefined && label !== '' ? label : (element.getAttribute('aria-label') ?? '')
    }
    const textOf = (element: Element): string => (element.textContent ?? '').trim().slice(0, 80)
    // 对话框里看得见的输入框（按可访问的名称或占位文字）与按钮（按文字）
    const controlsOf = (dialog: Element): string[] => [...dialog.querySelectorAll('input, textarea, button')].filter(visible).map(control => control.tagName === 'BUTTON' ? textOf(control) : (control.getAttribute('aria-label') ?? control.getAttribute('placeholder') ?? ''))
    const DIALOG = '[role="dialog"], [role="alertdialog"]'
    // SDK 的侧栏（ui 的 Sidebar）：展开时 aria-expanded 为真，标题在它的 header 里
    const SIDEBAR = '[data-u-comp="sidebar"]'
    const sidebar = document.querySelector(`${SIDEBAR}[aria-expanded="true"]`)
    return {
      dialogs: [...document.querySelectorAll(DIALOG)].filter(visible).map(element => ({ name: nameOf(element), text: textOf(element), controls: controlsOf(element) })),
      // 对话框里的列表算对话框的一部分（对话框按名称核对）
      menus: [...document.querySelectorAll('[role="menu"], [role="listbox"]')].filter(element => visible(element) && element.closest(DIALOG) === null).map(element => nameOf(element) || textOf(element)),
      sidebar: sidebar === null ? null : (sidebar.querySelector('header')?.textContent ?? '').trim(),
      parts: [...new Set([...document.querySelectorAll('[data-u-comp]')]
        .filter(element => visible(element) && element.closest(DIALOG) === null && element.parentElement?.closest(SIDEBAR) == null)
        .map(element => element.getAttribute('data-u-comp') ?? ''))].sort(),
      // 正在关的（data-removed）不算
      toasts: [...document.querySelectorAll(toast)].filter(element => visible(element) && element.getAttribute('data-removed') !== 'true').map(textOf),
    }
  }, TOAST)
}

/** 关掉能关的通知，等它们收起（收起时有动画，期间仍然挡着点击）；不能关的消息不在画布上，不管 */
export async function dismissNotifications(page: Page): Promise<void> {
  const closable = page.locator(`${TOAST}:not([data-removed="true"]) [data-close-button]`)
  for (let count = await closable.count(); count > 0; count = await closable.count()) {
    await closable.first().click()
    await expect(closable, '等通知关掉').toHaveCount(count - 1)
  }
  await expect(page.locator(`${TOAST}[data-removed="true"]`), '等关掉的通知收起').toHaveCount(0)
}
