import { describe, it, expect } from 'vitest'
import { switchProjectDir, isPathInProject, acceptProjectMeta, projectMetaFor, type MetaOf } from '../src/renderer/projectSwitch'

function ports(leaveAnswer: boolean) {
  const log: string[] = []
  return {
    log,
    ports: {
      leave: async () => { log.push('leave'); return leaveAnswer },
      closeScreens: () => { log.push('close') },
      setDir: (d: string | null) => { log.push(`setDir:${d}`) },
    },
  }
}

describe('switchProjectDir', () => {
  it('X1 別のフォルダへ・確かめが通る', async () => {
    const t = ports(true)
    expect(await switchProjectDir('/a', '/b', t.ports)).toBe(true)
    expect(t.log).toEqual(['leave', 'close', 'setDir:/b'])
  })
  it('X2 確かめで断られたら閉じず切り替えない', async () => {
    const t = ports(false)
    expect(await switchProjectDir('/a', '/b', t.ports)).toBe(false)
    expect(t.log).toEqual(['leave'])
  })
  it('X3 同じフォルダは確かめず閉じない', async () => {
    const t = ports(true)
    expect(await switchProjectDir('/a', '/a', t.ports)).toBe(true)
    expect(t.log).toEqual(['setDir:/a'])
  })
  it('X4 null へは確かめず閉じる', async () => {
    const t = ports(true)
    expect(await switchProjectDir('/a', null, t.ports)).toBe(true)
    expect(t.log).toEqual(['close', 'setDir:null'])
  })
  it('X5 null からは確かめて閉じる', async () => {
    const t = ports(true)
    expect(await switchProjectDir(null, '/b', t.ports)).toBe(true)
    expect(t.log).toEqual(['leave', 'close', 'setDir:/b'])
  })
})

describe('isPathInProject', () => {
  it('X6 フォルダの中・フォルダそのもの・似た名前・末尾の / ・dir 無し', () => {
    expect(isPathInProject('/p/a/x.html', '/p/a')).toBe(true)
    expect(isPathInProject('/p/a', '/p/a')).toBe(true)
    expect(isPathInProject('/p/ab/x', '/p/a')).toBe(false)
    expect(isPathInProject('/p/a/x', '/p/a/')).toBe(true)
    expect(isPathInProject('/q/p/a/x', '/p/a')).toBe(false)
    expect(isPathInProject('/p/a/x', null)).toBe(false)
    expect(isPathInProject('/p/a/x', undefined)).toBe(false)
  })
})

describe('acceptProjectMeta・projectMetaFor', () => {
  it('X7 見ているフォルダの答えだけ入る', () => {
    const prev: MetaOf<string> = { dir: '/b', meta: 'B' }
    expect(acceptProjectMeta(prev, { dir: '/a', meta: 'A' }, '/b')).toBe(prev)
    expect(acceptProjectMeta(prev, { dir: '/b', meta: 'B2' }, '/b')).toEqual({ dir: '/b', meta: 'B2' })
    expect(acceptProjectMeta(null, { dir: '/a', meta: 'A' }, '/b')).toBeNull()
    expect(acceptProjectMeta(null, { dir: '/b', meta: 'B' }, '/b')).toEqual({ dir: '/b', meta: 'B' })
    expect(acceptProjectMeta({ dir: '/a', meta: 'A' }, { dir: '/b', meta: 'B' }, '/b')).toEqual({ dir: '/b', meta: 'B' })
  })
  it('X7 別のフォルダのメタは使わない', () => {
    const s: MetaOf<string> = { dir: '/a', meta: 'A' }
    expect(projectMetaFor(s, '/b')).toBeNull()
    expect(projectMetaFor(s, '/a')).toBe('A')
    expect(projectMetaFor(null, '/a')).toBeNull()
    expect(projectMetaFor(s, null)).toBeNull()
  })
})
