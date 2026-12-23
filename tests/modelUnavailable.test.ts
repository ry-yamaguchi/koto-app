import { describe, it, expect } from 'vitest'
import { isModelUnavailableMessage } from '../src/shared/modelUnavailable'

describe('isModelUnavailableMessage', () => {
  it('実測の原文（docs/measure-openfile.md の HTTP 400）・大文字小文字・前後の文に当たる', () => {
    expect(isModelUnavailableMessage('HTTP 400 "This model is not available"')).toBe(true)
    expect(isModelUnavailableMessage('400 this model is not available.')).toBe(true)
    expect(isModelUnavailableMessage('Error: THIS MODEL IS NOT AVAILABLE')).toBe(true)
  })
  it('ほかの失敗・文字列でない値には当たらない', () => {
    expect(isModelUnavailableMessage('429 Too Many Requests')).toBe(false)
    expect(isModelUnavailableMessage('model not found')).toBe(false)
    expect(isModelUnavailableMessage('503 Service not available')).toBe(false)
    expect(isModelUnavailableMessage('The requested resource is not available')).toBe(false)
    expect(isModelUnavailableMessage('tools are not available for this model')).toBe(false)
    expect(isModelUnavailableMessage(undefined)).toBe(false)
    expect(isModelUnavailableMessage(new Error('This model is not available'))).toBe(false)
  })
})
