export const TRACKING_INTERVAL_MS = 3000

export function getTrackingStatus(tripStatus, recordedAt, now = Date.now()) {
  if (['delivered', 'completed', 'cancelled'].includes(tripStatus)) return 'TRIP COMPLETED'
  if (!recordedAt) return 'WAITING FOR GPS'
  const timestamp = new Date(recordedAt).getTime()
  if (!Number.isFinite(timestamp)) return 'WAITING FOR GPS'
  const age = Math.max(0, (now - timestamp) / 1000)
  if (age <= 10) return 'LIVE'
  if (age <= 30) return 'DELAYED'
  return 'OFFLINE'
}

export function startLiveTracking({
  geolocation = globalThis.navigator?.geolocation,
  send,
  onLocation,
  onError,
  intervalMs = TRACKING_INTERVAL_MS,
  queueOffline = false,
  queueStorage = null,
  queueKey = null,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
}) {
  if (!geolocation?.watchPosition) throw new Error('This device does not support GPS location sharing.')
  let latest = null
  const pending = []
  if (queueOffline && queueStorage && queueKey) {
    try {
      const saved = JSON.parse(queueStorage.getItem(queueKey) || '[]')
      if (Array.isArray(saved)) pending.push(...saved.filter(p => p && typeof p.sample_id === 'string' && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Date.now()-Date.parse(p.captured_at) <= 3600000 && Date.parse(p.captured_at) <= Date.now()+5000).slice(-1200))
    } catch { /* storage unavailable; continue in memory */ }
  }
  const persist = () => {
    if (!queueStorage || !queueKey) return
    try { if(pending.length) queueStorage.setItem(queueKey,JSON.stringify(pending)); else queueStorage.removeItem(queueKey) } catch { /* storage unavailable */ }
  }
  let queuedId = null
  let inFlight = false
  let stopped = false
  let watchId
  let timerId
  let requestController

  const stop = (preserve = false) => {
    if (stopped) return
    stopped = true
    if (!preserve) { pending.length = 0; persist() }
    latest = null
    if (timerId !== undefined) clearIntervalFn(timerId)
    if (watchId !== undefined) geolocation.clearWatch(watchId)
    requestController?.abort()
  }

  const onGpsError = (error) => {
    latest = null
    const denied = error?.code === 1
    onError?.(new Error(denied
      ? 'Location permission was denied. Allow location access in your browser settings.'
      : 'GPS is unavailable. Check location permission and try again.'))
    if (denied) stop()
  }

  const tick = async () => {
    if (stopped || inFlight || (!latest && !pending.length)) return
    if (queueOffline && latest && latest.sample_id !== queuedId) {
      queuedId = latest.sample_id
      pending.push(latest)
      if (pending.length > 1200) pending.shift()
      persist()
    }
    while (pending.length && Date.now() - Date.parse(pending[0].captured_at) > 3600000) pending.shift()
    persist()
    if (queueOffline ? !pending.length : !latest) return
    inFlight = true
    requestController = new AbortController()
    try {
      const count = queueOffline ? Math.min(pending.length, 8) : 1
      for (let index = 0; index < count && !stopped; index++) {
        const point = queueOffline ? pending[0] : latest
        if (!point) break
        try {
          const result = await send(point, requestController.signal)
          if (queueOffline) {pending.shift();persist()}
          if (!stopped) onLocation?.(result, point)
        } catch (error) {
          if (queueOffline && error?.status === 422) {pending.shift();persist();continue}
          if (queueOffline && [401,403,404,409].includes(error?.status)) {stop();throw error}
          throw error
        }
      }
    } catch (error) {
      if (!stopped && error?.name !== 'AbortError') onError?.(error)
    } finally {
      inFlight = false
      requestController = null
    }
  }

  watchId = geolocation.watchPosition((position) => {
    const { latitude, longitude, accuracy, speed, heading } = position.coords
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      onGpsError(new Error('GPS returned invalid coordinates.'))
      return
    }
    latest = {
      latitude,
      longitude,
      accuracy: Number.isFinite(accuracy) ? accuracy : null,
      speed: Number.isFinite(speed) ? speed : null,
      heading: Number.isFinite(heading) ? heading : null,
      ...(queueOffline ? {sample_id: globalThis.crypto.randomUUID(), captured_at: new Date(position.timestamp || Date.now()).toISOString()} : {}),
    }
  }, onGpsError, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 })
  timerId = setIntervalFn(tick, intervalMs)

  return stop
}

export function startLocationPolling({
  fetchLatest,
  onUpdate,
  onError,
  intervalMs = TRACKING_INTERVAL_MS,
  repeat = true,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
}) {
  let stopped = false
  let inFlight = false
  let timerId
  let requestController

  const poll = async () => {
    if (stopped || inFlight) return
    inFlight = true
    requestController = new AbortController()
    try {
      const result = await fetchLatest(requestController.signal)
      if (!stopped) onUpdate?.(result)
    } catch (error) {
      if (!stopped && error?.name !== 'AbortError') onError?.(error)
    } finally {
      inFlight = false
      requestController = null
    }
  }
  void poll()
  if (repeat) timerId = setIntervalFn(poll, intervalMs)

  return () => {
    if (stopped) return
    stopped = true
    if (timerId !== undefined) clearIntervalFn(timerId)
    requestController?.abort()
  }
}
