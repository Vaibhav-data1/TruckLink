import test from 'node:test'
import assert from 'node:assert/strict'
import { startLiveTracking } from './tracking.js'

test('queued GPS survives restart, drains once, and clears on stop', async () => {
  const map = new Map()
  const storage = {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  let callback, tick
  const geo={watchPosition:fn=>{callback=fn;return 1},clearWatch:()=>{}}
  const options={geolocation:geo,queueOffline:true,queueStorage:storage,queueKey:'owner:trip',setIntervalFn:fn=>{tick=fn;return 1},clearIntervalFn:()=>{}}
  const stop=startLiveTracking({...options,send:async()=>{throw Error('offline')}})
  callback({timestamp:Date.now(),coords:{latitude:26.2,longitude:78.2,accuracy:10}})
  await tick()
  const queued=JSON.parse(map.get('owner:trip'))
  assert.equal(queued.length,1)
  stop(true)
  assert.equal(map.has('owner:trip'),true)
  const sent=[]
  const stop2=startLiveTracking({...options,send:async p=>{sent.push(p);return {}}})
  await tick()
  assert.deepEqual(sent,queued)
  assert.equal(map.has('owner:trip'),false)
  callback({timestamp:Date.now(),coords:{latitude:26.21,longitude:78.2,accuracy:10}})
  await tick()
  stop2()
  assert.equal(map.has('owner:trip'),false)
})
