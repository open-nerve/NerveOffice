// 两类编辑器共用的链接地址（link-address.ts）：规则本身在 contracts 的 link-address.test.ts，这里只看文字文档多出来的一条
import { expect, it } from 'vitest'
import { docLinkAddress } from './link-address.ts'

it('文字文档收的地址：按平台的规则规范；不合法的与文内锚点都不收', () => {
  expect(docLinkAddress(' HTTPS://Example.com ')).toBe('https://example.com/')
  expect(docLinkAddress('mailto:a@example.com')).toBe('mailto:a@example.com')
  expect(docLinkAddress('/documents/1')).toBe('/documents/1')
  for (const refused of ['example.com', '#标题', 'javascript:void(0)', '', undefined])
    expect(docLinkAddress(refused), String(refused)).toBeNull()
})
