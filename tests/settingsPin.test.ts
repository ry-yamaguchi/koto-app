// 設定の窓の「送った先へ送り直す」の判断（settingsPin.ts）。
import { describe, it, expect } from 'vitest'
import { createPin, SETTINGS_PIN_MS } from '../src/renderer/settingsPin'

describe('createPin', () => {
  it('期限は3秒', () => { expect(SETTINGS_PIN_MS).toBe(3000) })
  it('更新の依頼のあと onResize は更新の枠を返す', () => {
    const pin = createPin<string>()
    pin.pinTo('update', 1000)
    expect(pin.onResize(1500)).toBe('update')
  })
  it('標準指示の依頼のあとは標準指示の節を返す', () => {
    const pin = createPin<string>()
    pin.pinTo('instruction', 1000)
    expect(pin.onResize(2000)).toBe('instruction')
  })
  it('期限を過ぎたら null', () => {
    const pin = createPin<string>()
    pin.pinTo('update', 1000)
    expect(pin.onResize(1000 + SETTINGS_PIN_MS - 1)).toBe('update')
    expect(pin.onResize(1000 + SETTINGS_PIN_MS)).toBeNull()
  })
  it('stop のあと null', () => {
    const pin = createPin<string>()
    pin.pinTo('update', 1000)
    pin.stop()
    expect(pin.onResize(1001)).toBeNull()
  })
  it('あとの依頼が先の依頼の送り先を置き換える', () => {
    const pin = createPin<string>()
    pin.pinTo('update', 1000)
    pin.pinTo('instruction', 1500)
    expect(pin.onResize(2000)).toBe('instruction')
  })
  it('依頼の前は null', () => {
    expect(createPin<string>().onResize(0)).toBeNull()
  })
})
