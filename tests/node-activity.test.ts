import {expect, test} from 'bun:test'
import {NodeActivity, REACTION_MS, MAX_NODE_REACTIONS} from '../src/engine/miniature/nodeActivity'
import type {TrafficEvent} from '../src/shared/types'

const event: TrafficEvent = {
  id: 'packet',
  from: 'a',
  to: 'b',
  heardAt: 100,
  payloadType: 4,
  confidence: 'inferred',
}

test('node activity is short-lived, direction-specific and bounded', () => {
  const activity = new NodeActivity()
  activity.record(event, 'departure', 100)
  activity.record(event, 'departure', 120)
  activity.record(event, 'arrival', 200)
  expect(activity.active(200)).toEqual([
    {id: 'a', phase: 'departure', at: 120},
    {id: 'b', phase: 'arrival', at: 200},
  ])
  expect(activity.active(200 + REACTION_MS)).toEqual([])
  for (let i = 0; i < MAX_NODE_REACTIONS + 50; i++)
    activity.record({...event, from: String(i)}, 'departure', 1000)
  expect(activity.active(1000)).toHaveLength(MAX_NODE_REACTIONS)
  activity.clear()
  expect(activity.active(1000)).toEqual([])
})
