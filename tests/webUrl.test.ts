import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { webUrlOf, webHrefOf } from '../src/shared/webUrl'

const codeOnly = (src: string) => src.split('\n').filter(l => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*')).join('\n')
const count = (hay: string, needle: string) => hay.split(needle).length - 1

const URL_ROWS: Array<[unknown, string]> = [
  ['https://a.example/', 'https://a.example/'],
  ['http://a.example', 'http://a.example/'],
  ['HTTPS://A.EXAMPLE/', 'https://a.example/'],
  [' https://a.example/ ', 'https://a.example/'],
]
const NULL_ROWS: unknown[] = [
  'file:///x', 'javascript:alert(1)', 'data:,x', 'about:blank', 'mailto:a@example.com', 'ftp://x/', 'httpx://a',
  '', ' ', 'not a url', undefined, null, 1, {},
]

describe('WU1 webUrlOf: http・https だけ URL を返す', () => {
  for (const [input] of URL_ROWS) {
    it(`URL を返す: ${JSON.stringify(input)}`, () => {
      expect(webUrlOf(input)).toBeInstanceOf(URL)
    })
  }
  for (const input of NULL_ROWS) {
    it(`null を返す: ${JSON.stringify(input)}`, () => {
      expect(webUrlOf(input)).toBeNull()
    })
  }
})

describe('WU2 webHrefOf: 正規化した文字か undefined', () => {
  for (const [input, want] of URL_ROWS) {
    it(`${JSON.stringify(input)} は ${want}`, () => {
      expect(webHrefOf(input)).toBe(want)
    })
  }
  for (const input of NULL_ROWS) {
    it(`undefined を返す: ${JSON.stringify(input)}`, () => {
      expect(webHrefOf(input)).toBeUndefined()
    })
  }
})

describe('WU3 webUrl.ts のソース', () => {
  const src = codeOnly(readFileSync(join(__dirname, '..', 'src/shared/webUrl.ts'), 'utf-8'))
  it('import・require(・startsWith( が無い', () => {
    expect(src).not.toContain('import')
    expect(src).not.toContain('require(')
    expect(src).not.toContain('startsWith(')
  })
  it("'http:' と 'https:' がそれぞれちょうど1回", () => {
    expect(count(src, "'http:'")).toBe(1)
    expect(count(src, "'https:'")).toBe(1)
  })
})
