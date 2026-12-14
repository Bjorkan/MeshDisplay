import {expect, test} from 'bun:test'
import {tourStep} from '../src/engine/camera/Director'
import {qualityDpr, qualityName, qualityShadows} from '../src/engine/camera/quality'

test('quality names fall back to medium and map to render cost', () => {
  expect(qualityName('low')).toBe('low')
  expect(qualityName('high')).toBe('high')
  expect(qualityName('ultra')).toBe('medium')
  expect(qualityDpr('low')).toEqual([1, 1])
  expect(qualityDpr('medium')).toEqual([1, 1.5])
  expect(qualityDpr('high')).toEqual([1, 2])
  expect(qualityShadows('low')).toBe(false)
  expect(qualityShadows('medium')).toBe(true)
})

test('tour steps cycle and handle empty routes', () => {
  expect(tourStep(0, 3)).toBe(1)
  expect(tourStep(2, 3)).toBe(0)
  expect(tourStep(0, 0)).toBe(0)
})
