import { describe, it, expect } from 'vitest'
import { appRoutingUids, isAppRouting, APPRUN_PUBLISHER, APPRUN_VARIANT } from '../src/shared/appLog'

// G-4: アプリを消すときに消すルーティングの選び方。一致する uid だけ（架空の値）。
// 原本の行には数値の id もある。返すのは uid（id ではない）
const row = (o: Record<string, unknown> = {}) => ({
  id: 110000000001, uid: 'uid-1', resource_id: 100000000003, publisher: { code: APPRUN_PUBLISHER }, variant: APPRUN_VARIANT.logs, ...o,
})
const RID = '100000000003'

describe('appRoutingUids', () => {
  it('一致だけを返す', () => {
    const data = { results: [row({ uid: 'a' }), row({ uid: 'b', resource_id: 999 }), row({ uid: 'c' })] }
    expect(appRoutingUids(data, RID, 'logs')).toEqual(['a', 'c'])
  })
  it('数値と文字列の resource_id を同じとみなす', () => {
    expect(appRoutingUids({ results: [row({ uid: 'n' }), row({ uid: 's', resource_id: RID })] }, RID, 'logs')).toEqual(['n', 's'])
  })
  it('resource_id が違う・null は入らない', () => {
    expect(appRoutingUids({ results: [row({ resource_id: 1 }), row({ resource_id: null })] }, RID, 'logs')).toEqual([])
  })
  it('専有型の publisher は入らない', () => {
    expect(appRoutingUids({ results: [row({ publisher: { code: 'apprun-dedicated' } })] }, RID, 'logs')).toEqual([])
  })
  it('variant が違う（logs に applicationmetrics）は入らない・metrics では入る', () => {
    const data = { results: [row({ variant: APPRUN_VARIANT.metrics })] }
    expect(appRoutingUids(data, RID, 'logs')).toEqual([])
    expect(appRoutingUids(data, RID, 'metrics')).toEqual(['uid-1'])
  })
  it('uid が無い・空・文字列でないものは入らない', () => {
    expect(appRoutingUids({ results: [row({ uid: undefined }), row({ uid: '' }), row({ uid: 5 })] }, RID, 'logs')).toEqual([])
  })
  it('results が無い・resourceId が空・形が違うときは空', () => {
    expect(appRoutingUids({}, RID, 'logs')).toEqual([])
    expect(appRoutingUids(null, RID, 'logs')).toEqual([])
    expect(appRoutingUids({ results: [row()] }, '', 'logs')).toEqual([])
  })
})

describe('isAppRouting', () => {
  it('uid の有無によらず、resource_id・publisher・variant の一致だけを見る', () => {
    expect(isAppRouting(row({ uid: undefined }), RID, 'logs')).toBe(true)
    expect(isAppRouting(row(), RID, 'logs')).toBe(true)
    expect(isAppRouting(row({ resource_id: 1 }), RID, 'logs')).toBe(false)
    expect(isAppRouting(row({ resource_id: null }), RID, 'logs')).toBe(false)
    expect(isAppRouting(row({ publisher: { code: 'apprun-dedicated' } }), RID, 'logs')).toBe(false)
    expect(isAppRouting(row(), RID, 'metrics')).toBe(false)
    expect(isAppRouting(row(), '', 'logs')).toBe(false)
    expect(isAppRouting(null, RID, 'logs')).toBe(false)
  })
})
