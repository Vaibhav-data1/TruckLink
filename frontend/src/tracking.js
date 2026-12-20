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
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
}) {
  if (!geolocation?.watchPosition) throw new Error('This device does not support GPS location sharing.')
  let latest = null
  let inFlight = false
  let stopped = false
  let watchId
  let timerId
  let requestController

  const stop = () => {
    if (stopped) return
    stopped = true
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
    if (stopped || inFlight || !latest) return
    inFlight = true
    requestController = new AbortController()
    try {
      const result = await send(latest, requestController.signal)
      if (!stopped) onLocation?.(result, latest)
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
