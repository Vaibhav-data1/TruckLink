import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DEMO_BOOKING, DEMO_ROUTE, demoLocationAt } from '../src/demoTracking.js'
import {
  getTrackingStatus,
  startLiveTracking,
  startLocationPolling,
  TRACKING_INTERVAL_MS,
} from '../src/tracking.js'

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('tracking intervals and server timestamp status thresholds', () => {
  assert.equal(TRACKING_INTERVAL_MS, 3000)
  const now = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(getTrackingStatus('in_transit', '2026-01-01T00:00:00Z', now), 'LIVE')
  assert.equal(getTrackingStatus('in_transit', '2025-12-31T23:59:50Z', now), 'LIVE')
  assert.equal(getTrackingStatus('in_transit', '2025-12-31T23:59:49Z', now), 'DELAYED')
  assert.equal(getTrackingStatus('in_transit', '2025-12-31T23:59:30Z', now), 'DELAYED')
  assert.equal(getTrackingStatus('in_transit', '2025-12-31T23:59:29Z', now), 'OFFLINE')
  assert.equal(getTrackingStatus('in_transit', null, now), 'WAITING FOR GPS')
  assert.equal(getTrackingStatus('completed', null, now), 'TRIP COMPLETED')
})

test('driver GPS watcher sends latest coordinates every three seconds and cleans up', async () => {
  let success
  let clearedWatch
  let timerCallback
  let clearedTimer
  const sent = []
  const received = []
  const geolocation = {
    watchPosition(onSuccess, onError, options) {
      success = onSuccess
      assert.equal(typeof onError, 'function')
      assert.equal(options.enableHighAccuracy, true)
      assert.equal(options.maximumAge, 0)
      return 14
    },
    clearWatch(id) { clearedWatch = id },
  }
  const stop = startLiveTracking({
    geolocation,
    send: async (point) => { sent.push(point); return { recorded_at: 'server-time' } },
    onLocation: (result, point) => received.push({ result, point }),
    onError: (error) => { throw error },
    setIntervalFn(callback, interval) { timerCallback = callback; assert.equal(interval, 3000); return 7 },
    clearIntervalFn(id) { clearedTimer = id },
  })

  success({ coords: { latitude: 18.5, longitude: 73.8, accuracy: 6, speed: 4, heading: 120 } })
  await timerCallback()
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0], { latitude: 18.5, longitude: 73.8, accuracy: 6, speed: 4, heading: 120 })
  success({ coords: { latitude: 18.51, longitude: 73.81, accuracy: 5, speed: 3, heading: 121 } })
  await timerCallback()
  assert.equal(sent[1].latitude, 18.51)
  assert.equal(received.length, 2)

  stop()
  assert.equal(clearedWatch, 14)
  assert.equal(clearedTimer, 7)
  assert.equal(sent.length, 2)
})

test('driver GPS permission denial stops the watcher and reports actionable guidance', async () => {
  let gpsError
  let clearedWatch = false
  let clearedTimer = false
  const errors = []
  const geolocation = {
    watchPosition(_success, onError) { gpsError = onError; return 3 },
    clearWatch() { clearedWatch = true },
  }
  startLiveTracking({
    geolocation,
    send: async () => assert.fail('denied GPS must not send a location'),
    onError: (error) => errors.push(error.message),
    setIntervalFn: () => 4,
    clearIntervalFn: () => { clearedTimer = true },
  })

  gpsError({ code: 1 })
  assert.match(errors[0], /permission was denied/i)
  assert.equal(clearedWatch, true)
  assert.equal(clearedTimer, true)
})

test('GPS and network failures do not fabricate locations or overlap requests', async () => {
  let success
  let timerCallback
  let pendingResolve
  let calls = 0
  const errors = []
  const geolocation = {
    watchPosition(onSuccess) { success = onSuccess; return 1 },
    clearWatch() {},
  }
  const stop = startLiveTracking({
    geolocation,
    send: () => {
      calls += 1
      if (calls === 1) return new Promise((resolve) => { pendingResolve = resolve })
      return Promise.reject(new Error('network unavailable'))
    },
    onError: (error) => errors.push(error.message),
    setIntervalFn(callback) { timerCallback = callback; return 2 },
    clearIntervalFn() {},
  })

  await timerCallback()
  assert.equal(calls, 0)
  success({ coords: { latitude: 18.5, longitude: 73.8, accuracy: null, speed: null, heading: null } })
  const first = timerCallback()
  const overlapping = timerCallback()
  assert.equal(calls, 1)
  pendingResolve({})
  await Promise.all([first, overlapping])
  await timerCallback()
  assert.equal(calls, 2)
  assert.equal(errors[0], 'network unavailable')
  stop()
})

test('customer polling runs immediately and at three-second intervals without overlap', async () => {
  let timerCallback
  let pendingResolve
  let clearedTimer
  let calls = 0
  const updates = []
  const stop = startLocationPolling({
    fetchLatest: () => {
      calls += 1
      return new Promise((resolve) => { pendingResolve = resolve })
    },
    onUpdate: (value) => updates.push(value),
    setIntervalFn(callback, interval) { timerCallback = callback; assert.equal(interval, 3000); return 9 },
    clearIntervalFn(id) { clearedTimer = id },
  })
  await flush()
  assert.equal(calls, 1)
  await timerCallback()
  assert.equal(calls, 1)
  pendingResolve({ status: 'LIVE' })
  await flush()
  timerCallback()
  await flush()
  assert.equal(calls, 2)
  assert.deepEqual(updates, [{ status: 'LIVE' }])
  stop()
  assert.equal(clearedTimer, 9)
})

test('tracking cleanup aborts an in-flight GPS upload', async () => {
  let success
  let timerCallback
  let requestSignal
  let clearedWatch = false
  const stop = startLiveTracking({
    geolocation: {
      watchPosition(onSuccess) { success = onSuccess; return 2 },
      clearWatch() { clearedWatch = true },
    },
    send: (_point, signal) => {
      requestSignal = signal
      return new Promise(() => {})
    },
    setIntervalFn(callback) { timerCallback = callback; return 8 },
    clearIntervalFn() {},
  })
  success({ coords: { latitude: 18.5, longitude: 73.8, accuracy: 10, speed: null, heading: null } })
  void timerCallback()
  await flush()
  stop()
  assert.equal(requestSignal.aborted, true)
  assert.equal(clearedWatch, true)
})

test('demo route is isolated from real GPS booking transport', () => {
  assert.equal(DEMO_BOOKING.mode, 'simulated')
  assert.match(DEMO_BOOKING.tracking_number, /^TL-\d{4}-DEMO0001$/)
  assert.ok(DEMO_ROUTE.length > 2)
  assert.deepEqual(demoLocationAt(0), {
    latitude: DEMO_ROUTE[0].latitude,
    longitude: DEMO_ROUTE[0].longitude,
    id: 1,
    accuracy: 8,
    speed: 11,
    heading: 42,
  })
  assert.equal(demoLocationAt(999).id, DEMO_ROUTE.length)
})

test('PWA shell does not cache private API responses', () => {
  const serviceWorker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'))
  assert.match(serviceWorker, /if \(url\.pathname\.startsWith\('\/api\/'\)\) return/)
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.icons[0].src, '/trucklink-icon.svg')
})
