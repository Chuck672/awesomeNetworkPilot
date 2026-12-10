import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clamp,
  scoreSample,
  ewma,
  updateState,
  shouldSwitch,
  isNodeName,
} from '../scripts/path-sentinel.ts'

test('score rewards fast, clean paths', () => {
  const fast = scoreSample({ rttMs: 50, jitterMs: 5, lossRatio: 0, speedBps: 2_500_000, ok: true })
  const slow = scoreSample({ rttMs: 320, jitterMs: 30, lossRatio: 0.13, speedBps: 90_000, ok: true })
  assert.ok(fast > 90, `fast=${fast}`)
  assert.ok(slow < 50, `slow=${slow}`)
  assert.ok(fast > slow + 40)
})

test('failed samples score zero and clamp bounds hold', () => {
  assert.equal(scoreSample({ rttMs: 10, jitterMs: 0, lossRatio: 0, speedBps: 1e9, ok: false }), 0)
  const awful = scoreSample({ rttMs: 5000, jitterMs: 1000, lossRatio: 1, speedBps: 1, ok: true })
  assert.equal(awful, 0)
  assert.equal(clamp(120, 0, 100), 100)
})

test('ewma moves toward the new sample', () => {
  assert.equal(ewma(10, 20, 0.5), 15)
  assert.equal(ewma(Number.NaN, 20, 0.5), 20)
})

test('updateState keeps sample count and smooths metrics', () => {
  const first = updateState(undefined, 'n1', { rttMs: 100, jitterMs: 10, lossRatio: 0.1, speedBps: 100_000, ok: true }, 1000)
  assert.equal(first.samples, 1)
  const second = updateState(first, 'n1', { rttMs: 200, jitterMs: 20, lossRatio: 0.2, speedBps: 200_000, ok: true }, 2000)
  assert.equal(second.samples, 2)
  assert.ok(second.rttMs > 100 && second.rttMs < 200)
  assert.ok(second.speedBps > 100_000 && second.speedBps < 200_000)
})

test('shouldSwitch needs samples, hysteresis and cooldown', () => {
  const base = {
    node: 'a', samples: 5, speedBps: 1_000_000, rttMs: 100, jitterMs: 5,
    lossRatio: 0, score: 80, lastOkAt: 1, lastSwitchAt: 0,
  }
  const better = { ...base, node: 'b', score: 92 }
  assert.equal(shouldSwitch(base, { ...better, samples: 1 }, { now: 1000, minSamples: 3 }), false)
  assert.equal(shouldSwitch(base, better, { now: 1000, minSamples: 3, hysteresis: 8, cooldownMs: 0 }), true)
  assert.equal(shouldSwitch(base, better, { now: 1000, minSamples: 3, hysteresis: 20, cooldownMs: 0 }), false)
  assert.equal(shouldSwitch(base, better, { now: 1000, minSamples: 3, hysteresis: 8, cooldownMs: 5000 }), false)
  assert.equal(shouldSwitch(undefined, better, { now: 1000, minSamples: 3 }), true)
})

test('node filter excludes groups and metadata rows', () => {
  assert.equal(isNodeName('香港 01'), true)
  assert.equal(isNodeName('自动选择'), false)
  assert.equal(isNodeName('剩余流量 71GB'), false)
  assert.equal(isNodeName('DIRECT'), false)
  assert.equal(isNodeName('REJECT-DROP'), false)
})
