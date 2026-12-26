// 文字文档插入与编辑链接的对话框（M6-P4 S3 spec §3.2）：代替 SDK 的表单。SDK 的表单不收本站的相对地址与单段的主机名，把 mailto: 写坏，
// 命令没写成时也已经关上、输入的内容随之丢掉。这里画在 SDK 的对话框里（internal-api/doc-dialog.ts，link-policy.ts 打开），样子与“插入表格”一致；
// 判定与写入都在外面，这个组件只管两栏输入、说明与焦点：
// - 地址不能用时说明写在地址栏下面，输入都留着，焦点回到地址栏；
// - 回车等于“确定”：用表单自己的提交，输入法用回车选字时浏览器不会提交；
// - 不用 autoFocus：SDK 的对话框打开时要先记下焦点原来在哪儿，关上时才还得回去（UR-048 的补丁）。组件自己抢先聚焦的话，它就记不到。
//   打开之后焦点由对话框放到第一栏
import type { FormEvent, ReactNode } from 'react'
import { Button, Input } from '@univerjs/design'
import { useId, useRef, useState } from 'react'
import { DOC_LINK_TEXTS } from '../profile/doc-locale.ts'

export interface DocLinkValues {
  /** 没有文字一栏时为 undefined */
  readonly text: string | undefined
  readonly address: string
}

export interface DocLinkDialogProps {
  /** 文字一栏先填的内容；undefined 时不给这一栏 */
  readonly initialText: string | undefined
  readonly initialAddress: string
  /** 写进文档：交回要显示在地址栏下面的说明，写好了是 undefined（对话框由外面关上） */
  readonly submit: (values: DocLinkValues) => string | undefined
  readonly cancel: () => void
  /** 去掉这条链接；插入时没有 */
  readonly remove: (() => void) | undefined
}

// SDK 的输入框的类型里没有 id：标签包住输入框，不靠 id 关联
const FIELD = 'univer-mb-3 univer-flex univer-flex-col'
const LABEL = 'univer-mb-2 univer-text-sm univer-text-gray-900 dark:!univer-text-gray-0'

export function DocLinkDialog({ initialText, initialAddress, submit, cancel, remove }: DocLinkDialogProps): ReactNode {
  const problemId = useId()
  const [text, setText] = useState(initialText ?? '')
  const [address, setAddress] = useState(initialAddress)
  const [problem, setProblem] = useState<string>()
  const addressRef = useRef<HTMLInputElement>(null)

  const confirm = (event: FormEvent): void => {
    event.preventDefault()
    const found = submit({ text: initialText === undefined ? undefined : text, address })
    setProblem(found)
    if (found !== undefined)
      addressRef.current?.focus()
  }

  return (
    <form noValidate autoComplete="off" onSubmit={confirm}>
      {initialText !== undefined && (
        <label className={FIELD}>
          <span className={LABEL}>{DOC_LINK_TEXTS.text}</span>
          <Input value={text} placeholder={DOC_LINK_TEXTS.textPlaceholder} onChange={setText} />
        </label>
      )}
      <div className="univer-mb-3">
        <label className="univer-flex univer-flex-col">
          <span className={LABEL}>{DOC_LINK_TEXTS.address}</span>
          <Input
            ref={addressRef}
            value={address}
            placeholder={DOC_LINK_TEXTS.addressPlaceholder}
            aria-invalid={problem !== undefined}
            aria-describedby={problem === undefined ? undefined : problemId}
            onChange={(value) => {
              setAddress(value)
              setProblem(undefined)
            }}
          />
        </label>
        {problem !== undefined && <div id={problemId} role="alert" className="univer-mt-1 univer-text-xs univer-text-red-500">{problem}</div>}
      </div>
      <div className="univer-flex univer-justify-end univer-gap-2">
        {remove !== undefined && <Button type="button" variant="text" className="univer-mr-auto" onClick={remove}>{DOC_LINK_TEXTS.remove}</Button>}
        <Button type="button" onClick={cancel}>{DOC_LINK_TEXTS.cancel}</Button>
        <Button type="submit" variant="primary">{DOC_LINK_TEXTS.confirm}</Button>
      </div>
    </form>
  )
}
