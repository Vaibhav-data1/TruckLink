import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'
import { getTrackingStatus, startLiveTracking, startLocationPolling, TRACKING_INTERVAL_MS } from './tracking.js'
import { DEMO_BOOKING, DEMO_ROUTE, demoLocationAt } from './demoTracking.js'

const API = import.meta.env.VITE_API_URL
  || (import.meta.env.PROD ? 'https://trucklink-96g9.onrender.com' : 'http://localhost:8000')
const DEMO_TRACKING_ENABLED = !import.meta.env.PROD && import.meta.env.VITE_DEMO_TRACKING === 'true'
const CURRENT_YEAR = new Date().getFullYear()
const CURRENT_HOUR = new Date().getHours()
const RATE = 20
const FACTOR = { mini: 1, pickup: 1.15, truck: 1.35, heavy: 1.7 }
const LABEL = {
  open: 'Finding a driver', accepted: 'Driver accepted', awaiting_loading: 'Waiting for loading verification',
  loading_verified: 'Load verified', in_transit: 'On the way', delivered: 'Delivery verification needed',
  completed: 'Completed', cancelled: 'Cancelled',
}

async function api(path, { token, ...options } = {}) {
  const headers = { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(`${API}${path}`, { ...options, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    const issue = new Error(typeof body.detail === 'string' ? body.detail : 'Something went wrong. Please try again.')
    issue.status = response.status
    throw issue
  }
  return response.status === 204 ? null : response.json()
}

function MapView({ point, route = [], follow = false, recenterTick = 0 }) {
  const ref = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const routeRef = useRef(null)
  const animationRef = useRef(null)

  useEffect(() => {
    if (!ref.current) return undefined
    const map = L.map(ref.current, { scrollWheelZoom: false }).setView([22.9734, 78.6569], 5)
    mapRef.current = map
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors', maxZoom: 19,
    }).addTo(map)
    routeRef.current = L.polyline([], { color: '#147c68', weight: 5, opacity: 0.75 }).addTo(map)
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current)
      markerRef.current = null
      routeRef.current = null
      mapRef.current?.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    routeRef.current?.setLatLngs(route.map((item) => [item.latitude, item.longitude]))
    if (!point) return
    const destination = L.latLng(point.latitude, point.longitude)
    if (!markerRef.current) {
      markerRef.current = L.marker(destination, {
        icon: L.divIcon({ className: 'truck-marker-shell', html: '<span aria-hidden="true">▰</span>', iconSize: [36, 36], iconAnchor: [18, 18] }),
      }).addTo(map).bindPopup('Latest shared truck location')
      map.setView(destination, 12)
      return
    }

    if (animationRef.current) cancelAnimationFrame(animationRef.current)
    const marker = markerRef.current
    const origin = marker.getLatLng()
    const started = performance.now()
    const duration = 1800
    const animate = (now) => {
      const progress = Math.min((now - started) / duration, 1)
      const eased = 1 - ((1 - progress) ** 3)
      const position = L.latLng(
        origin.lat + ((destination.lat - origin.lat) * eased),
        origin.lng + ((destination.lng - origin.lng) * eased),
      )
      marker.setLatLng(position)
      if (follow) map.panTo(position, { animate: false })
      if (progress < 1) animationRef.current = requestAnimationFrame(animate)
      else animationRef.current = null
    }
    animationRef.current = requestAnimationFrame(animate)
  }, [point, route, follow])

  useEffect(() => {
    if (recenterTick && point && mapRef.current) {
      mapRef.current.setView([point.latitude, point.longitude], Math.max(mapRef.current.getZoom(), 12))
    }
  }, [recenterTick, point])

  return <div className="map-frame">
    <div ref={ref} className="map" aria-label="Map showing the truck and travelled route" />
    {!point && <div className="map-empty">Waiting for the driver’s first GPS update.</div>}
  </div>
}

function openDocsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('trucklink-offline-documents', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('documents', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new Error('Offline storage is unavailable on this device.'))
  })
}

function App() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('trucklink-session') || 'null') } catch { return null }
  })
  const [page, setPage] = useState('home')
  const [bookings, setBookings] = useState([])
  const [selected, setSelected] = useState(null)
  const [profile, setProfile] = useState(null)
  const [locationData, setLocationData] = useState(null)
  const [routePoints, setRoutePoints] = useState([])
  const [followTruck, setFollowTruck] = useState(true)
  const [documentState, setDocumentState] = useState({ bookingId: null, documents: [] })
  const [meter, setMeter] = useState(null)
  const [matchedJobs, setMatchedJobs] = useState(null)
  const [voice, setVoice] = useState(false)
  const [voiceLanguage, setVoiceLanguage] = useState('en-IN')
  const hindi = voiceLanguage === 'hi-IN'
  const announcedLoads = useRef(new Set())
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [installPrompt, setInstallPrompt] = useState(null)
  const token = session?.token
  const selectedBookingId = selected?.id
  const selectedStatus = selected?.status
  const selectedTrackingNumber = selected?.tracking_number
  const selectedConsent = selected?.location_sharing_consent
  const userRole = session?.user.role
  useEffect(() => {
    if (!session || !selectedBookingId || (selectedStatus === 'in_transit' && selectedConsent)) return
    localStorage.removeItem(`trucklink-gps:${session.user.id}:${selectedBookingId}`)
  }, [session, selectedBookingId, selectedStatus, selectedConsent])

  const say = (text) => { setNotice(text); setError('') }
  const problem = (text) => { setError(text); setNotice('') }
  const refresh = useCallback(async () => {
    if (!token) return
    try {
      const rows = await api('/api/bookings', { token })
      setBookings(rows)
      setSelected((current) => current ? (rows.find((row) => row.id === current.id) || current) : current)
    } catch (issue) { problem(issue.message) }
  }, [token])

  useEffect(() => {
    const network = () => setOnline(navigator.onLine)
    const install = (event) => { event.preventDefault(); setInstallPrompt(event) }
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    window.addEventListener('beforeinstallprompt', install)
    if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js')
    return () => {
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
      window.removeEventListener('beforeinstallprompt', install)
    }
  }, [])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    if (!token) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 15000)
    return () => clearInterval(timer)
  }, [token, refresh])
  useEffect(() => {
    if (!token) { setProfile(null); return }
    api('/api/auth/me', { token }).then(setProfile).catch((issue) => problem(issue.message))
  }, [token])
  useEffect(() => {
    if (!selectedBookingId || !token) return undefined
    let active = true
    const mergeRoute = (incoming) => setRoutePoints((previous) => {
      const points = new Map(previous.map((point) => [`${point.booking_id}:${point.id}`, point]))
      incoming.forEach((point) => points.set(`${point.booking_id}:${point.id}`, point))
      return [...points.values()].slice(-500)
    })
    api(`/api/bookings/${selectedBookingId}/documents`, { token })
      .then((rows) => { if (active) setDocumentState({ bookingId: selectedBookingId, documents: rows }) })
      .catch((issue) => { if (active) problem(issue.message) })

    const canTrack = ['in_transit', 'delivered', 'completed', 'cancelled'].includes(selectedStatus)
    if (!canTrack) {
      return () => { active = false }
    }
    api(`/api/bookings/${selectedBookingId}/location/history?limit=500`, { token })
      .then((result) => {
        if (active) mergeRoute(result.locations.map((point) => ({ ...point, booking_id: selectedBookingId })))
      })
      .catch((issue) => { if (active) problem(issue.message) })
    const stopPolling = userRole === 'customer'
      ? startLocationPolling({
        fetchLatest: (signal) => api(`/api/bookings/${selectedBookingId}/location`, { token, signal }),
        onUpdate: (result) => {
          setLocationData({
            booking_id: selectedBookingId,
            ...result,
            clock_offset_ms: result.server_time ? Date.parse(result.server_time) - Date.now() : 0,
          })
          if (result.location) mergeRoute([{
            ...result.location,
            recorded_at: result.recorded_at,
            booking_id: selectedBookingId,
          }])
        },
        onError: (issue) => { if (active) problem(issue.message) },
        repeat: selectedStatus === 'in_transit',
      })
      : undefined
    return () => {
      active = false
      stopPolling?.()
    }
  }, [selectedBookingId, selectedStatus, token, userRole])

  useEffect(() => {
    if (
      !token ||
      userRole !== 'driver' ||
      selectedStatus !== 'in_transit' ||
      !selectedConsent
    ) return undefined
    try {
      const stop = startLiveTracking({
        queueOffline: true,
        queueStorage: localStorage,
        queueKey: `trucklink-gps:${session.user.id}:${selectedBookingId}`,
        send: (point, signal) => api(`/api/bookings/${selectedBookingId}/location`, {
          token, method: 'POST', body: JSON.stringify(point), signal,
        }),
        onLocation: (result) => {
          setLocationData({
            booking_id: selectedBookingId,
            tracking_number: selectedTrackingNumber,
            status: result.status,
            stale: false,
            age_seconds: 0,
            location: result.location,
            recorded_at: result.recorded_at,
            server_time: result.server_time,
            clock_offset_ms: result.server_time ? Date.parse(result.server_time) - Date.now() : 0,
          })
          setRoutePoints((previous) => {
            const points = new Map(previous.map((item) => [`${item.booking_id}:${item.id}`, item]))
            const point = { ...result.location, recorded_at: result.recorded_at, booking_id: selectedBookingId }
            points.set(`${selectedBookingId}:${point.id}`, point)
            return [...points.values()].slice(-500)
          })
        },
        onError: (issue) => problem(issue.message),
      })
      return () => stop(true)
    } catch (issue) {
      problem(issue.message)
      return undefined
    }
  }, [token, userRole, selectedBookingId, selectedStatus, selectedConsent, selectedTrackingNumber])

  useEffect(() => {
    setMeter(null)
    if (!token || !selectedBookingId || !['in_transit','delivered','completed'].includes(selectedStatus)) return
    let active = true
    let busy = false
    const load = async () => {
      if (busy) return
      busy = true
      try {
        const result = await api(`/api/bookings/${selectedBookingId}/trip-meter`, { token })
        if (active) setMeter({ ...result, bookingId: selectedBookingId })
      } catch { if (active) setMeter(null) }
      finally { busy = false }
    }
    void load()
    const timer = setInterval(load, 3000)
    return () => { active = false; clearInterval(timer) }
  }, [token, selectedBookingId, selectedStatus])

  function speak(message) {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(message)
    utterance.lang = voiceLanguage
    window.speechSynthesis.speak(utterance)
  }

  const active = useMemo(() => bookings.filter((b) => !['completed', 'cancelled'].includes(b.status)), [bookings])
  const complete = useMemo(() => bookings.filter((b) => b.status === 'completed'), [bookings])
  useEffect(() => {
    setMatchedJobs(null)
    if (!token || userRole !== 'driver' || page !== 'market') return
    let alive = true
    const load = () => api('/api/driver/matching', { token }).then(rows => { if (alive) setMatchedJobs(rows) }).catch(() => {})
    void load()
    const timer = setInterval(load, 15000)
    return () => { alive = false; clearInterval(timer) }
  }, [token, userRole, page, bookings])
  const available = useMemo(() => bookings.filter((b) => b.status === 'open'), [bookings])
  useEffect(() => {
    if (!token || userRole !== 'driver' || !voice || page !== 'market') return
    const fresh = available.filter(job => !announcedLoads.current.has(job.id))
    if (!fresh.length) return
    fresh.forEach(job => announcedLoads.current.add(job.id))
    const job = fresh[0]
    speak(voiceLanguage === 'hi-IN' ? `नया माल: ${job.goods_type}, ${job.pickup} से ${job.destination}, किराया ${job.fare} रुपये` : `New load: ${job.goods_type}, from ${job.pickup} to ${job.destination}, fare ${job.fare} rupees`)
  }, [available, voice, voiceLanguage, token, userRole, page])
  const estimate = (km, type) => Math.max(500, Math.round(Number(km || 0) * RATE * FACTOR[type || 'truck']))
  const selectBooking = (booking) => { setSelected(booking); setPage('booking') }

  async function lookupTracking(event) {
    event.preventDefault()
    const trackingNumber = new FormData(event.currentTarget).get('tracking_number')
    try {
      const booking = await api(`/api/tracking/${encodeURIComponent(trackingNumber.trim())}`, { token })
      setSelected(booking)
      setPage('booking')
      event.currentTarget.reset()
    } catch (issue) { problem(issue.message) }
  }

  async function authenticate(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const result = await api(`/api/auth/${page === 'register' ? 'register' : 'login'}`, {
        method: 'POST', body: JSON.stringify({ ...data, ...(data.capacity_kg ? { capacity_kg: Number(data.capacity_kg) } : {}) }),
      })
      localStorage.setItem('trucklink-session', JSON.stringify(result))
      setSession(result)
      setPage('dashboard')
      say(`Welcome, ${result.user.name}!`)
      if (voice) speak(voiceLanguage === "hi-IN" ? `ट्रकलिंक में आपका स्वागत है, ${result.user.name}` : `Welcome to TruckLink, ${result.user.name}`)
    } catch (issue) { problem(issue.message) }
  }

  async function createBooking(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    try {
      const result = await api('/api/bookings', {
        token, method: 'POST',
        body: JSON.stringify({ ...data, weight_kg: Number(data.weight_kg), distance_km: Number(data.distance_km), ...Object.fromEntries(["pickup_lat","pickup_lon","destination_lat","destination_lon"].map(k=>[k,data[k]?.trim()?Number(data[k]):null])) }),
      })
      await refresh()
      setSelected(result)
      setPage('booking')
      say(`Request created. Estimated fare: ₹${result.fare.toLocaleString('en-IN')}.`)
    } catch (issue) { problem(issue.message) }
  }

  async function perform(path, options = {}, message = 'Changes saved.') {
    try {
      const result = await api(path, { token, ...options })
      if (result?.demo_code) say(`${result.demo_label}. Code: ${result.demo_code}`)
      else say(message)
      await refresh()
      if (selected) setSelected(await api(`/api/bookings/${selected.id}`, { token }))
      return result
    } catch (issue) { problem(issue.message); return null }
  }

  async function accept(job) {
    const result = await perform(`/api/bookings/${job.id}/accept`, { method: 'POST' }, 'Job accepted. Coordinate loading verification with your customer.')
    if (result) { setSelected(result); setPage('booking') }
  }

  async function verify(event, booking, kind) {
    event.preventDefault()
    const code = new FormData(event.currentTarget).get('code')
    const result = await perform(`/api/bookings/${booking.id}/verify-otp`, {
      method: 'POST', body: JSON.stringify({ kind, code }),
    }, 'Code verified.')
    if (result) { setSelected(result); event.currentTarget.reset() }
  }

  async function issueCode(kind) {
    const result = await perform(`/api/bookings/${selected.id}/otp`, {
      method: 'POST', body: JSON.stringify({ kind }),
    }, 'Demo code created.')
    if (result?.demo_code) navigator.clipboard?.writeText(result.demo_code).catch(() => {})
  }

  async function setLocationConsent(booking, consent) {
    if (consent && !window.isSecureContext && location.hostname !== 'localhost') {
      problem('Live GPS requires HTTPS. Open TruckLink on a secure connection.')
      return
    }
    const result = await perform(`/api/bookings/${booking.id}/location/consent`, {
      method: 'POST',
      body: JSON.stringify({ consent }),
    }, consent ? 'Location consent saved. GPS updates will begin automatically.' : 'Location sharing stopped.')
    if (result) setSelected(await api(`/api/bookings/${booking.id}`, { token }))
  }

  async function upload(event) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('file')
    if (!file?.name) return
    const body = new FormData()
    body.append('file', file)
    const result = await perform(`/api/bookings/${selected.id}/documents`, { method: 'POST', body }, 'PDF uploaded securely.')
    if (result) {
      setDocumentState({ bookingId: selected.id, documents: await api(`/api/bookings/${selected.id}/documents`, { token }) })
      event.currentTarget.reset()
    }
  }

  async function saveOffline(doc, quiet = false) {
    try {
      const response = await fetch(`${API}/api/documents/${doc.id}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error('Could not download the document.')
      const db = await openDocsDb()
      const blob = await response.blob()
      const tx = db.transaction('documents', 'readwrite')
      tx.objectStore('documents').put({ id: doc.id, filename: doc.filename, blob, ownerId: session?.user.id })
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)})
      db.close()
      if(!quiet) say(`${doc.filename} saved on this device for offline access.`)
    } catch (issue) { problem(issue.message) }
  }

  const syncedDocuments = useRef(new Set())
  useEffect(()=>{
    if(!token || !online || !selectedBookingId || !session) return
    if(localStorage.getItem('trucklink-auto-pdf:'+session.user.id)!=='true')return
    for(const doc of (documentState.documents||[])){
      const key=session.user.id+':'+doc.id
      if(!doc.filename.startsWith('trucklink-')||syncedDocuments.current.has(key))continue
      syncedDocuments.current.add(key)
      void saveOffline(doc,true)
    }
  },[token,online,selectedBookingId,documentState,session])
    async function showOfflineDocs() {
    try {
      const db = await openDocsDb()
      const rows = await new Promise((resolve) => {
        const request = db.transaction('documents').objectStore('documents').getAll()
        request.onsuccess = () => resolve(request.result)
      })
      const ownRows = rows.filter(row => session && row.ownerId === session.user.id)
      if (!ownRows.length) { say('No offline PDFs saved yet. Open a booking and choose “Save offline”.'); return }
      ownRows.forEach((row) => {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(row.blob)
        link.download = row.filename
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      })
      say(`${ownRows.length} saved PDF${ownRows.length > 1 ? 's' : ''} opened from this device.`)
    } catch (issue) { problem(issue.message) }
  }

  async function saveProfile(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    const result = await perform('/api/auth/me', { method: 'PATCH', body: JSON.stringify(data) }, 'Profile updated.')
    if (result) setProfile({ ...profile, ...result })
  }

  async function install() {
    if (!installPrompt) { say('Open your browser menu and choose “Install app” or “Add to Home screen”.'); return }
    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  function signOut() {
    for (const key of Object.keys(localStorage)) if(key.startsWith(`trucklink-gps:${session?.user.id}:`)) localStorage.removeItem(key)
    if (selected?.status === 'in_transit' && selected.location_sharing_consent && token) {
      void api(`/api/bookings/${selected.id}/location/consent`, {
        token, method: 'POST', body: JSON.stringify({ consent: false }), keepalive: true,
      }).catch((issue) => console.error('Could not revoke location consent during sign out:', issue))
    }
    announcedLoads.current.clear()
    window.speechSynthesis?.cancel()
    localStorage.removeItem('trucklink-session')
    setSession(null); setSelected(null); setBookings([]); setLocationData(null); setRoutePoints([]); setDocumentState({bookingId:null,documents:[]}); setPage('home')
    say('Signed out. Offline documents remain saved on this device.')
  }

  const current = selected ? (bookings.find((b) => b.id === selected.id) || selected) : null
  const currentLocationData = current && locationData?.booking_id === current.id ? locationData : null
  const currentRoute = routePoints.filter((point) => point.booking_id === current?.id)
  const documents = documentState.bookingId === current?.id ? documentState.documents : []
  const nav = session ? [
    ['dashboard', hindi ? 'होम' : 'Home', '⌂'],
    [session.user.role === 'customer' ? 'create' : 'market', session.user.role === 'customer' ? (hindi ? 'ट्रक बुक करें' : 'Book a truck') : (hindi ? 'माल खोजें' : 'Find loads'), '+'],
    ['history', hindi ? 'यात्राएँ' : 'Trips', '▤'], ['profile', hindi ? 'प्रोफ़ाइल' : 'Profile', '○'],
  ] : []

  return <div className="app-shell">
    <header className="topbar">
      <button className="brand" onClick={() => setPage(session ? 'dashboard' : 'home')}><span className="brand-mark">T</span><span>Truck<span>Link</span></span></button>
      <div className="top-actions"><span className={`network ${online ? 'is-online' : 'is-offline'}`}><i />{online ? (hindi?'ऑनलाइन':'Online') : (hindi?'ऑफ़लाइन':'Offline')}</span><button className="button button-outline button-small" onClick={install}>Install app</button>{session && <button className="avatar" onClick={() => setPage('profile')} aria-label="Profile">{session.user.name[0]}</button>}</div>
    </header>
    <div style={{padding: '8px 16px'}}>
      <label><input type="checkbox" checked={voice} onChange={e => { setVoice(e.target.checked); if (!e.target.checked) window.speechSynthesis?.cancel() }} /> Voice assistance</label>
      <label> Voice language <select value={voiceLanguage} onChange={e => setVoiceLanguage(e.target.value)}><option value="en-IN">English</option><option value="hi-IN">हिन्दी</option></select></label>
      {voice && session?.user.role === 'driver' && available.length > 0 && <button className="button button-small" onClick={() => speak(available.map(job => `${job.goods_type}, from ${job.pickup} to ${job.destination}, fare ${job.fare} rupees`).join('. '))}>Read available loads</button>}
    </div>
    {page === 'booking' && meter?.bookingId === selectedBookingId && meter && <section style={{padding: '16px'}} aria-label="Trip meter">
      <h2>Trip meter</h2>
      <p>Truck ID: {meter.truck_id ?? 'Unavailable'} · Observed distance: {meter.observed_km} km</p>
      <p>Duration: {meter.elapsed_seconds == null ? 'Unavailable' : Math.floor(meter.elapsed_seconds / 60) + ' min ' + meter.elapsed_seconds % 60 + ' sec'} · GPS gaps: {meter.gps_gaps}</p>
      <p>Indicative fare: ₹{(meter.fare_preview.final_paise / 100).toFixed(2)} (preview only, not a charge)</p>
    </section>}
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
    {error && <div className="alert" role="alert">{error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}

    {!session && page === 'home' && <Landing setPage={setPage} showOfflineDocs={showOfflineDocs} />}
    {!session && ['login', 'register'].includes(page) && <Auth page={page} setPage={setPage} onSubmit={authenticate} />}
    {!session && page === 'login' && <DemoOtpLogin onLogin={result => {localStorage.setItem('trucklink-session',JSON.stringify(result));setSession(result);setPage('dashboard')}} />}
    {session && <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-user"><span className="avatar avatar-large">{session.user.name[0]}</span><div><strong>{session.user.name}</strong><small>{session.user.role === 'customer' ? 'Goods owner' : 'Truck driver'}</small></div></div>
        <nav>{nav.map(([key, label, icon]) => <button key={key} className={page === key ? 'nav-item active' : 'nav-item'} onClick={() => { setPage(key); setSelected(null) }}><span>{icon}</span>{label}</button>)}</nav>
        <div className="sidebar-bottom"><button className="nav-item" onClick={() => setPage('help')}><span>?</span>Help & guidance</button><button className="nav-item" onClick={showOfflineDocs}><span>↓</span>Offline documents</button><button className="nav-item" onClick={signOut}><span>↪</span>Sign out</button><p>Demo payments only — no real money is moved.</p></div>
      </aside>
      <main className="content">
        {page === 'dashboard' && <Dashboard user={session.user} active={active} complete={complete} setPage={setPage} select={selectBooking} lookup={lookupTracking} demoEnabled={DEMO_TRACKING_ENABLED} />}
        {page === 'dashboard' && session.user.role === 'driver' && <DriverServices token={token} />}
        {page === 'create' && <CreateBooking onSubmit={createBooking} estimate={estimate} />}
        {page === 'market' && <Marketplace jobs={matchedJobs ?? available} onAccept={accept} onSelect={selectBooking} />}
        {page === 'history' && <History bookings={bookings} onSelect={selectBooking} />}
        {page === 'booking' && current && <BookingDetail booking={current} role={session.user.role} locationData={currentLocationData} route={currentRoute} follow={followTruck} setFollow={setFollowTruck} documents={documents} issueCode={issueCode} verify={verify} perform={perform} setLocationConsent={setLocationConsent} onUpload={upload} saveOffline={saveOffline} />}
        {page === 'booking' && current && !['cancelled'].includes(current.status) && (current.customer_id === session.user.id || current.driver_id === session.user.id) && <TripExtras key={current.id} booking={current} token={token} role={userRole} />}
        {page === 'demo' && DEMO_TRACKING_ENABLED && <DemoTracking onBack={() => setPage('dashboard')} />}
        {page === 'profile' && profile && <Profile profile={profile} onSave={saveProfile} />}
        {page === 'profile' && <label><input type="checkbox" defaultChecked={localStorage.getItem('trucklink-auto-pdf:'+session.user.id)==='true'} onChange={e=>localStorage.setItem('trucklink-auto-pdf:'+session.user.id,String(e.target.checked))}/> Automatically save generated PDFs on this device</label>}
        {page === 'profile' && <AdminReview token={token} />}
        {page === 'help' && <Help />}
      </main>
    </div>}
    {session && <nav className="mobile-nav" aria-label="Main navigation">{nav.map(([key, label, icon]) => <button key={key} className={page === key ? 'active' : ''} onClick={() => { setPage(key); setSelected(null) }}><span>{icon}</span>{label}</button>)}</nav>}
  </div>
}

function Landing({ setPage, showOfflineDocs }) {
  return <main className="landing">
    <section className="hero"><div><span className="eyebrow"><i /> FREIGHT, WITHOUT THE FRICTION</span><h1>Move goods.<br /><em>Move forward.</em></h1><p>One simple place to book a truck, find reliable loads and keep every trip on track.</p><div className="hero-buttons"><button className="button button-primary" onClick={() => setPage('register')}>Get started <span>→</span></button><button className="button button-quiet" onClick={() => setPage('login')}>I already have an account</button></div><div className="hero-proof">✓ &nbsp;Clear fares · Verified trip steps · Built for India</div></div>
      <div className="hero-art" aria-hidden="true"><div className="route-line"><i /><i /><i /></div><div className="route-card origin"><small>FROM</small><strong>Goods ready</strong><span>Pickup location</span></div><div className="truck-illustration"><div className="truck-box" /><div className="truck-cab" /><i /><i /></div><div className="route-card destination"><small>TO</small><strong>On its way</strong><span>Delivery destination</span></div><div className="art-note"><b>₹</b><span><strong>Fare upfront</strong><small>No surprises</small></span></div></div>
    </section>
    <section className="how"><div><span className="eyebrow">HOW TRUCKLINK WORKS</span><h2>Three steps. One smooth trip.</h2></div><div className="steps"><article><b>01</b><h3>Share your load</h3><p>Tell us where it starts, where it goes and what you’re moving.</p></article><article><b>02</b><h3>Match with a driver</h3><p>Drivers see the fare and trip details before accepting.</p></article><article><b>03</b><h3>Track and verify</h3><p>Follow the trip and confirm pickup and delivery with a demo OTP.</p></article></div></section>
    <footer><span>TruckLink © {CURRENT_YEAR}</span><button onClick={showOfflineDocs}>Saved offline PDFs</button><span>Academic demo · No real payment transfers</span></footer>
  </main>
}

function Auth({ page, setPage, onSubmit }) {
  return <main className="auth-page"><button className="back-link" onClick={() => setPage('home')}>← Back to TruckLink</button><section className="auth-card">
    <span className="eyebrow">{page === 'register' ? 'CREATE YOUR ACCOUNT' : 'WELCOME BACK'}</span><h1>{page === 'register' ? 'Let’s get moving.' : 'Good to see you.'}</h1><p>{page === 'register' ? 'Choose how you’ll use TruckLink. Update your profile anytime.' : 'Sign in to pick up where you left off.'}</p>
    <form className="form-stack" onSubmit={onSubmit}>
      {page === 'register' && <><label>Full name<input name="name" autoComplete="name" minLength="2" required placeholder="Your name" /></label><label>Phone number<input name="phone" type="tel" autoComplete="tel" minLength="8" required placeholder="+91 98765 43210" /></label><label>I am a<select name="role"><option value="customer">Goods owner</option><option value="driver">Truck driver</option></select></label><label className="driver-field">Truck type<select name="vehicle_type"><option value="mini">Mini truck</option><option value="pickup">Pickup</option><option value="truck">Truck</option><option value="heavy">Heavy truck</option></select></label><label className="driver-field">Truck registration<input name="registration" placeholder="e.g. MH 12 AB 1234" /></label></>}
      <label>Email address<input name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label><label>Password<input name="password" type="password" autoComplete={page === 'register' ? 'new-password' : 'current-password'} minLength={page === 'register' ? 8 : undefined} required placeholder={page === 'register' ? 'At least 8 characters' : 'Your password'} /></label><button className="button button-primary button-wide">{page === 'register' ? 'Create account' : 'Sign in'} <span>→</span></button>
    </form><p className="switch-auth">{page === 'register' ? 'Already have an account?' : 'New to TruckLink?'} <button onClick={() => setPage(page === 'register' ? 'login' : 'register')}>{page === 'register' ? 'Sign in' : 'Create an account'}</button></p>
  </section></main>
}

function Dashboard({ user, active, complete, setPage, select, lookup, demoEnabled }) {
  const total = complete.reduce((sum, item) => sum + item.fare, 0)
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow">YOUR TRUCKLINK</span><h1>{CURRENT_HOUR < 12 ? 'Good morning' : 'Good day'}, {user.name.split(' ')[0]}.</h1><p>{user.role === 'customer' ? 'Let’s get your next delivery moving.' : 'Your next load is just around the corner.'}</p></div><span className="heading-avatar">{user.name[0]}</span></div>
    <div className="stats"><article><span>Active trips</span><strong>{active.length}</strong><small>Bookings in progress</small></article><article><span>Completed</span><strong>{complete.length}</strong><small>Trips done so far</small></article><article><span>{user.role === 'customer' ? 'Trip spending' : 'Demo earnings'}</span><strong>₹{total.toLocaleString('en-IN')}</strong><small>Completed trips only</small></article></div>
    <section className="tracking-lookup panel"><div><span className="eyebrow">PRIVATE TRACKING LOOKUP</span><h2>Find a trip by tracking number</h2><p>Sign in as the booking customer or assigned driver to view its location.</p></div><form onSubmit={lookup}><label className="sr-only" htmlFor="tracking-number">Tracking number</label><input id="tracking-number" name="tracking_number" required placeholder={`TL-${CURRENT_YEAR}-XXXXXXXX`} /><button className="button button-primary">Open trip</button></form></section>
    {demoEnabled && <div className="demo-mode-card"><div><span className="demo-label">DEMO TRACKING</span><h3>Practice live tracking without a moving truck</h3><p>Uses a fixed simulated route and never writes GPS data to a real booking.</p></div><button className="button button-outline" onClick={() => setPage('demo')}>Open demo route →</button></div>}
    <div className="section-heading"><div><h2>{active.length ? 'Your active trips' : 'Ready when you are'}</h2><p>{active.length ? 'Choose a trip to see its details and next steps.' : 'Get started with your next freight trip.'}</p></div><button className="text-button" onClick={() => setPage(user.role === 'customer' ? 'create' : 'market')}>{user.role === 'customer' ? 'Book a truck' : 'Find loads'} →</button></div>
    {active.length ? <BookingList bookings={active.slice(0, 4)} onSelect={select} /> : <div className="empty-card"><div className="empty-symbol">{user.role === 'customer' ? '↗' : '⇄'}</div><h3>{user.role === 'customer' ? 'Move goods with confidence' : 'Find a load that fits your truck'}</h3><p>{user.role === 'customer' ? 'Set pickup, destination and cargo details. See an estimated fare before posting.' : 'Compare distance, cargo weight and estimated fare before accepting.'}</p><button className="button button-primary" onClick={() => setPage(user.role === 'customer' ? 'create' : 'market')}>{user.role === 'customer' ? 'Create a transport request' : 'Browse available loads'} <span>→</span></button></div>}
  </div>
}

function CreateBooking({ onSubmit, estimate }) {
  const [distance, setDistance] = useState('120')
  const [vehicle, setVehicle] = useState('truck')
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow">NEW TRANSPORT REQUEST</span><h1>Where should we go?</h1><p>Add your load details to get an upfront estimate.</p></div></div>
    <form className="panel form-stack" onSubmit={onSubmit}><div className="form-title"><b>1</b><span><strong>Trip details</strong><small>Use a town, city, or full address</small></span></div>
      <label>Pickup location<input name="pickup" minLength="2" required placeholder="e.g. Pune, Maharashtra" /></label><label>Destination<input name="destination" minLength="2" required placeholder="e.g. Mumbai, Maharashtra" /></label>
      <details><summary>Optional map coordinates for matching and route estimates</summary><div className="form-grid">{[['pickup_lat','Pickup latitude',90],['pickup_lon','Pickup longitude',180],['destination_lat','Destination latitude',90],['destination_lon','Destination longitude',180]].map(([name,label,limit])=><label key={name}>{label}<input name={name} type="number" min={-limit} max={limit} step="any"/></label>)}</div></details>
      <div className="form-grid"><label>Estimated distance (km)<input name="distance_km" type="number" min="1" max="5000" value={distance} onChange={(e) => setDistance(e.target.value)} required /><small>Estimate only — confirm before booking.</small></label><label>Truck type<select name="vehicle_type" value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="mini">Mini truck</option><option value="pickup">Pickup</option><option value="truck">Truck</option><option value="heavy">Heavy truck</option></select></label></div>
      <div className="form-title spaced"><b>2</b><span><strong>What are you moving?</strong><small>Help drivers check their truck capacity</small></span></div><div className="form-grid"><label>Goods type<input name="goods_type" required placeholder="e.g. Furniture, produce" /></label><label>Cargo weight (kg)<input name="weight_kg" type="number" min="1" max="100000" required placeholder="e.g. 1200" /></label></div>
      <label>Extra details <span className="optional">(optional)</span><textarea name="description" rows="3" maxLength="2000" placeholder="Loading notes or handling instructions" /></label>
      <div className="estimate"><div><span>Estimated fare</span><strong>₹{estimate(distance, vehicle).toLocaleString('en-IN')}</strong></div><small>₹{RATE}/km base × {vehicle} truck factor · minimum ₹500</small></div><p className="fine-print">Distance and fare are estimates. Final settlement is simulated in this prototype.</p><button className="button button-primary button-wide">Post transport request <span>→</span></button>
    </form></div>
}

function Marketplace({ jobs, onAccept, onSelect }) {
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow">AVAILABLE FREIGHT</span><h1>Find your next load.</h1><p>Review trip details and fare before you accept.</p></div><span className="count-pill">{jobs.length} available</span></div>
    {jobs.length ? <div className="job-grid">{jobs.map((job) => <article className="job-card" key={job.id}><div className="job-top"><span className="status-tag status-open">OPEN JOB</span><strong>₹{job.fare.toLocaleString('en-IN')}</strong></div><RouteText booking={job} /><div className="job-meta"><span>{job.distance_km} km</span><span>{job.goods_type}</span><span>{job.weight_kg.toLocaleString('en-IN')} kg</span></div>{job.return_load_candidate && <p>Potential return load {job.return_pickup_km != null && `· ${job.return_pickup_km} km straight-line from previous drop-off`}</p>}{job.description && <p>{job.description}</p>}<div className="job-actions"><button className="button button-primary" onClick={() => onAccept(job)}>Accept job</button><button className="button button-outline" onClick={() => onSelect(job)}>Details</button></div></article>)}</div> : <div className="empty-card"><h3>No open loads right now</h3><p>New customer requests show up here. Check back soon.</p></div>}
  </div>
}

function History({ bookings, onSelect }) {
  return <div className="page-wrap"><div className="page-heading"><div><span className="eyebrow">YOUR TRIPS</span><h1>Trip history</h1><p>Every request and its current status, in one place.</p></div></div>{bookings.length ? <BookingList bookings={bookings} onSelect={onSelect} /> : <div className="empty-card"><h3>No trips yet</h3><p>Your bookings will appear here when you post or accept a request.</p></div>}</div>
}

function BookingList({ bookings, onSelect }) {
  return <div className="booking-list">{bookings.map((b) => <button key={b.id} className="booking-row" onClick={() => onSelect(b)}><span className="booking-icon">{b.status === 'completed' ? '✓' : '↗'}</span><span className="booking-route"><strong>{b.pickup} <i>→</i> {b.destination}</strong><small>{b.goods_type} · {b.distance_km} km · {b.weight_kg.toLocaleString('en-IN')} kg · {b.tracking_number}</small></span><span className="booking-status"><strong>₹{b.fare.toLocaleString('en-IN')}</strong><small>{LABEL[b.status]}</small></span><span>›</span></button>)}</div>
}

function RouteText({ booking }) {
  return <div className="route-text"><div><i className="pickup-dot" /><span><small>PICKUP</small><strong>{booking.pickup}</strong></span></div><div><i className="destination-dot" /><span><small>DROP-OFF</small><strong>{booking.destination}</strong></span></div></div>
}

function BookingDetail({
  booking, role, locationData, route, follow, setFollow, documents, issueCode, verify, perform, setLocationConsent, onUpload, saveOffline,
}) {
  const customer = role === 'customer'
  const [now, setNow] = useState(() => Date.now())
  const [recenterTick, setRecenterTick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const point = locationData?.location
  const status = locationData
    ? getTrackingStatus(booking.status, locationData.recorded_at, now + (locationData.clock_offset_ms || 0))
    : getTrackingStatus(booking.status, null, now)
  const statusClass = status.toLowerCase().replaceAll(' ', '-')
  const timestamp = locationData?.recorded_at
  return <div className="page-wrap"><button className="back-link" onClick={() => history.back()}>← Back to trips</button><div className="page-heading"><div><span className="eyebrow">BOOKING TL-{String(booking.id).padStart(4, '0')}</span><h1>{booking.pickup} <i>→</i> {booking.destination}</h1><p>{booking.goods_type} · {booking.weight_kg.toLocaleString('en-IN')} kg · {booking.distance_km} km estimated</p></div><span className="status-tag">{LABEL[booking.status]}</span></div>
    <div className="tracking-number-card"><span>TRACKING NUMBER</span><strong>{booking.tracking_number}</strong><small>Share this number only with the customer or assigned driver.</small></div>
    <div className="detail-grid"><section className="panel"><div className="section-heading"><div><h2>Trip progress</h2><p>Both sides confirm important trip steps.</p></div></div>
      <ol className="progress">{[['accepted', 'Driver accepts'], ['loading_verified', 'Loading verified'], ['in_transit', 'Trip in progress'], ['completed', 'Delivery verified']].map(([key, label], index) => {
        const order = ['open', 'accepted', 'awaiting_loading', 'loading_verified', 'in_transit', 'delivered', 'completed']
        const reached = order.indexOf(booking.status) >= order.indexOf(key)
        return <li className={reached ? 'reached' : ''} key={key}><b>{reached ? '✓' : index + 1}</b><span><strong>{label}</strong><small>{['A driver has taken the job', 'Customer shares a demo code', 'Driver can share GPS location', 'Customer confirms delivery'][index]}</small></span></li>
      })}</ol>
      <div className="action-area">
        {customer && ['accepted','awaiting_loading'].includes(booking.status) && <button className="button button-primary" onClick={() => issueCode('start')}>Create loading verification code</button>}
        {customer && ['in_transit','delivered'].includes(booking.status) && <button className="button button-primary" onClick={() => issueCode('delivery')}>Create delivery verification code</button>}
        {!customer && ['awaiting_loading', 'delivered'].includes(booking.status) && <form className="otp-form" onSubmit={(e) => verify(e, booking, booking.status === 'delivered' ? 'delivery' : 'start')}><label>{booking.status === 'delivered' ? 'Delivery code from customer' : 'Loading code from customer'}<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength="6" required placeholder="6-digit demo code" /></label><button className="button button-primary">Verify code</button></form>}
        {!customer && booking.status === 'loading_verified' && <button className="button button-primary" onClick={() => perform(`/api/bookings/${booking.id}/status?status=in_transit`, { method: 'PATCH' }, 'Trip started. Share GPS during the trip.')}>Start trip</button>}
        {!customer && booking.status === 'in_transit' && <div className="consent-box"><p>Live GPS shares your device location with this booking’s customer every 3 seconds while this trip is active.</p><button className={`button ${booking.location_sharing_consent ? 'button-danger' : 'button-primary'}`} onClick={() => setLocationConsent(booking, !booking.location_sharing_consent)}>{booking.location_sharing_consent ? 'Stop sharing my location' : 'Consent & start live tracking'}</button></div>}
        {customer && booking.status === 'open' && <button className="button button-danger" onClick={() => perform(`/api/bookings/${booking.id}/status?status=cancelled`, { method: 'PATCH' }, 'Booking cancelled.')}>Cancel request</button>}
        {customer && !['completed', 'cancelled'].includes(booking.status) && <p className="fine-print">Ask your driver to enter the code. Codes are demo-only; no SMS is sent.</p>}
        {booking.status === 'completed' && <div className="success">Trip complete. Thank you for using TruckLink!</div>}
      </div>
    </section>
    <section className="panel"><div className="section-heading"><div><h2>Fare & payment</h2><p>Estimated pricing — demo settlement only.</p></div></div><div className="fare-rows"><div><span>{booking.distance_km} km estimated</span><b>₹{booking.fare.toLocaleString('en-IN')}</b></div><div><span>Paid (simulated)</span><b>₹{booking.paid.toLocaleString('en-IN')}</b></div><div className="fare-total"><span>Balance</span><b>₹{booking.balance.toLocaleString('en-IN')}</b></div></div>
      {customer && booking.status === 'accepted' && booking.balance > 0 && <button className="button button-outline button-wide" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=deposit`, { method: 'POST' }, 'Demo payment recorded. No money was transferred.')}>Simulate rounded advance</button>}
      {customer && booking.status === 'in_transit' && booking.balance > 0 && <button className="button button-outline" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=prearrival`, {method:'POST'}, 'Demo remaining estimate recorded.')}>Simulate pre-arrival payment</button>}
      {customer && booking.status === 'completed' && booking.balance > 0 && <button className="button button-primary button-wide" onClick={() => perform(`/api/bookings/${booking.id}/payment?kind=settlement`, { method: 'POST' }, 'Demo settlement recorded. No money was transferred.')}>Simulate final settlement</button>}
      {booking.final_demo_fare != null && <p>Final simulated distance fare: ₹{booking.final_demo_fare}</p>}
      <div className="demo-label">ACADEMIC DEMO · NO MONEY TRANSFERRED</div>
    </section>
    {!['open', 'cancelled'].includes(booking.status) && <section className="panel map-panel">
      <div className="section-heading"><div><span className="eyebrow">LIVE TRIP VIEW</span><h2>Truck tracking</h2><p>{booking.pickup} <span aria-hidden="true">→</span> {booking.destination}</p></div><span className={`tracking-status status-${statusClass}`}><i />{status}</span></div>
      <div className="map-controls"><label><input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} /> Follow truck</label><button className="button button-outline button-small" disabled={!point} onClick={() => setRecenterTick((value) => value + 1)}>Recenter</button></div>
      <MapView point={point} route={route} follow={follow} recenterTick={recenterTick} />
      <div className="tracking-facts">
        <div><small>{status === 'LIVE' ? 'CURRENT COORDINATES' : 'LAST KNOWN COORDINATES'}</small><strong>{point ? `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}` : 'Waiting for the driver’s first GPS update'}</strong></div>
        <div><small>LAST UPDATED</small><strong>{timestamp ? new Date(timestamp).toLocaleString() : 'No GPS update yet'}</strong></div>
        <div><small>GPS ACCURACY</small><strong>{point?.accuracy == null ? 'Not provided' : `±${Math.round(point.accuracy)} m`}</strong></div>
      </div>
      {status === 'DELAYED' && <p className="tracking-warning">GPS update is delayed. The map shows the last known position, not a current location.</p>}
      {status === 'OFFLINE' && <p className="tracking-warning">No GPS update in over 30 seconds. The map shows the last known position, not a current location.</p>}
      {!customer && booking.status === 'in_transit' && !booking.location_sharing_consent && <p className="fine-print">Automatic GPS updates are off until you provide consent. Your trip and booking continue normally.</p>}
      <p className="fine-print">Location access requires HTTPS (localhost is allowed). Browser backgrounding and battery-saving modes may pause GPS updates.</p>
    </section>}
    {booking.status !== 'cancelled' && <section className="panel"><div className="section-heading"><div><h2>Trip documents</h2><p>Upload a PDF and save it on this device for offline access.</p></div></div><form className="upload-row" onSubmit={onUpload}><input name="file" type="file" accept="application/pdf,.pdf" required /><button className="button button-outline">Upload PDF</button></form>
      {documents.map((doc) => <div className="document-row" key={doc.id}><strong>▤ &nbsp;{doc.filename}</strong><button className="text-button" onClick={() => saveOffline(doc)}>Save offline ↓</button><button className="text-button" onClick={() => saveOffline(doc)}>Download to offline library</button></div>)}
    </section>}
    </div></div>
}

function DemoTracking({ onBack }) {
    const [step, setStep] = useState(0)
    const [now, setNow] = useState(() => new Date().toISOString())
    useEffect(() => {
      const timer = setInterval(() => {
        setStep((current) => Math.min(current + 1, DEMO_ROUTE.length - 1))
        setNow(new Date().toISOString())
      }, TRACKING_INTERVAL_MS)
      return () => clearInterval(timer)
    }, [])
    const points = DEMO_ROUTE.slice(0, step + 1).map((item, index) => ({ ...item, id: index + 1 }))
    const point = demoLocationAt(step)
    const status = step === DEMO_ROUTE.length - 1 ? 'TRIP COMPLETED' : getTrackingStatus('in_transit', now)
    return <div className="page-wrap">
      <button className="back-link" onClick={onBack}>← Back to dashboard</button>
      <div className="page-heading"><div><span className="eyebrow">DEMO TRACKING · SIMULATED ROUTE</span><h1>Watch a sample trip move.</h1><p>This isolated demo booking uses a fixed sample route; it does not access GPS or update a real freight booking.</p></div><span className={`tracking-status status-${status.toLowerCase().replaceAll(' ', '-')}`}><i />{status}</span></div>
      <div className="tracking-number-card"><span>DEMO BOOKING TRACKING NUMBER</span><strong>{DEMO_BOOKING.tracking_number}</strong><small>Separate from real booking records and real GPS location history.</small></div>
      <section className="panel map-panel">
        <div className="section-heading"><div><h2>{DEMO_BOOKING.pickup} → {DEMO_BOOKING.destination} sample route</h2><p>Simulated location advances every 3 seconds.</p></div><span className="demo-label">DEMO TRACKING</span></div>
        <MapView point={point} route={points} follow />
        <div className="tracking-facts"><div><small>SIMULATED COORDINATES</small><strong>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</strong></div><div><small>LAST UPDATED</small><strong>{new Date(now).toLocaleString()}</strong></div><div><small>GPS ACCURACY</small><strong>±8 m · simulated</strong></div></div>
        <p className="tracking-warning">DEMO ONLY. These coordinates are illustrative and are never submitted to the real GPS endpoint.</p>
      </section>
    </div>
}

function Profile({ profile, onSave }) {
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow">YOUR ACCOUNT</span><h1>Profile & settings</h1><p>Keep your contact details up to date.</p></div></div><form className="panel form-stack" onSubmit={onSave}><label>Full name<input name="name" defaultValue={profile.name} required minLength="2" /></label><label>Phone number<input name="phone" type="tel" defaultValue={profile.phone} required minLength="8" /></label><label>Email address<input value={profile.email} readOnly /></label><label>Account type<input value={profile.role === 'customer' ? 'Goods owner' : 'Truck driver'} readOnly /></label>{profile.truck && <><label>Truck registration<input value={profile.truck.registration} readOnly /></label><label>Vehicle capacity<input value={`${profile.truck.capacity_kg.toLocaleString('en-IN')} kg`} readOnly /></label></>}<button className="button button-primary">Save profile</button></form></div>
}

function Help() {
  return <div className="page-wrap narrow"><div className="page-heading"><div><span className="eyebrow">HERE TO HELP</span><h1>Simple trip guidance</h1><p>TruckLink is an academic prototype, built to make freight steps clear.</p></div></div><div className="help-list"><article><b>01</b><div><h3>Fares are estimates</h3><p>Fares use estimated distance × ₹20/km, a vehicle type multiplier and ₹500 minimum. This is not a binding quote.</p></div></article><article><b>02</b><div><h3>Demo verification codes</h3><p>Customers create a code on the trip screen and share it with their driver. No SMS messages are sent.</p></div></article><article><b>03</b><div><h3>Payments are simulated</h3><p>Payment buttons record a demo deposit or settlement. No bank, card or wallet is charged.</p></div></article><article><b>04</b><div><h3>Live location sharing</h3><p>After explicit consent, the assigned driver’s browser shares actual device GPS every 3 seconds during an active trip. Sharing can be stopped at any time and is never enabled outside an active trip.</p></div></article><article><b>05</b><div><h3>Offline PDFs</h3><p>Save a booking document offline to access it from this device without a network connection.</p></div></article></div></div>
}


function DriverServices({token}) {
  const [earnings,setEarnings] = useState(null)
  const [result,setResult] = useState('')
  useEffect(() => { api('/api/driver/earnings',{token}).then(setEarnings).catch(e => setResult(e.message)) },[token])
  const submit = async (kind, amount) => {
    try { const row = await api('/api/demo/services',{token,method:'POST',body:JSON.stringify({kind,amount})}); setResult(`Sandbox record #${row.id}: ${row.status}. No real transaction.`) }
    catch(e) {setResult(e.message)}
  }
  return <section className="panel"><h2>Driver services</h2>
    {earnings && <p>Completed trips: {earnings.completed_trips} · Estimated gross: ₹{earnings.estimated_gross_rupees} · Sandbox payouts: ₹{earnings.sandbox_payout_rupees ?? 0} · Real payouts: ₹0</p>}
    <form onSubmit={e => {e.preventDefault(); void submit('fastag', Number(new FormData(e.currentTarget).get('amount')))}}><label>Demo FASTag recharge (₹)<input name="amount" type="number" min="100" max="10000" required /></label><button className="button button-outline">Record demo recharge</button></form>
    <button className="button button-outline" onClick={() => submit('verification')}>Request demo verification</button>
    <p role="status">{result}</p><p>Sandbox only. No toll balance or verified identity is issued.</p>
  </section>
}

function TripExtras({booking,token,role}) {
  const [result,setResult] = useState('')
  const [rating,setRating] = useState(null)
  const [eta,setEta] = useState(null)
  const [disputes,setDisputes] = useState([])
  const [autopay,setAutopay] = useState(null)
  const [services,setServices] = useState([])
  const arrivalNotified = useRef(false)
  const base = `/api/bookings/${booking.id}`
  const loadDisputes = () => api(base+'/disputes',{token}).then(setDisputes).catch(e=>setResult(e.message))
  const loadExtras=()=>{api(base+'/demo-autopay',{token}).then(setAutopay).catch(()=>{});api('/api/demo/services',{token}).then(rows=>setServices(rows.filter(x=>x.booking_id===booking.id))).catch(()=>{})}
  useEffect(()=>{void loadDisputes(); loadExtras(); api(base+'/driver-rating',{token}).then(setRating).catch(()=>{})},[base,token,booking.status])
  useEffect(()=>{
    if(eta?.near_estimated_arrival && !arrivalNotified.current && booking.status==='in_transit'){
      arrivalNotified.current=true
      setResult('Estimated arrival is near. Confirm actual location before delivery.')
      if('Notification' in window && Notification.permission==='granted') new Notification('TruckLink: estimated arrival is near')
    }
  },[eta,booking.status])
  useEffect(()=>{
    if(booking.status !== 'in_transit') return
    let alive=true
    const load=()=>api(base+'/arrival-estimate',{token}).then(x=>{if(alive)setEta(x)}).catch(()=>{})
    void load(); const timer=setInterval(load,15000)
    return ()=>{alive=false;clearInterval(timer)}
  },[base,token,booking.status])
  async function post(path,body) {
    try { await api(path,{token,method:'POST',body:JSON.stringify(body)});setResult('Record saved.');void loadDisputes();loadExtras() }
    catch(e){setResult(e.message)}
  }
  async function receipt() {
    try {
      const res=await fetch(API+base+'/receipt.pdf',{headers:{Authorization:`Bearer ${token}`}})
      if(!res.ok) throw new Error('Receipt unavailable')
      const url=URL.createObjectURL(await res.blob());const link=document.createElement('a');link.href=url;link.download='trucklink-trip.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
    }catch(e){setResult(e.message)}
  }
  return <section className="panel"><h2>Trip services</h2>
    {role==='customer' && ['accepted','awaiting_loading'].includes(booking.status) && <label><input type="checkbox" checked={!!autopay?.enabled} onChange={e=>post(base+'/demo-autopay',{enabled:e.target.checked})}/> Authorize automatic demo payments (no money moves)</label>}
    {autopay?.enabled && <p>Automatic sandbox payments enabled. {autopay.review_required?'Distance review required; no automatic final payout.':autopay.payout_paise!=null?`Demo payout ₹${autopay.payout_paise/100}`:''}</p>}
    {role==='customer' && booking.status==='open' && <form onSubmit={e=>{e.preventDefault();void post('/api/demo/services',{kind:'stops',booking_id:booking.id,stops:String(new FormData(e.currentTarget).get('stops')).split('\n').map(x=>x.trim()).filter(Boolean)})}}><label>Intermediate stops (one per line)<textarea name="stops" required maxLength="2000"/></label><button className="button button-outline">Save stops</button></form>}
    {services.filter(x=>x.kind==='stops').slice(0,1).map(x=><div key={x.id}><p>Stops: {x.stops.join(' → ')}</p>{role==='driver'&&<a target="_blank" rel="noreferrer" href={'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(booking.destination)+'&waypoints='+encodeURIComponent(x.stops.join('|'))+'&travelmode=driving'}>Open stops in external navigation</a>}</div>)}
    {services.filter(x=>['insurance','claim','dispute_resolution','mileage_review'].includes(x.kind)).map(x=><p key={x.id}>{x.kind}: {x.status} {x.review_note||x.note||''}</p>)}
    {booking.status==='in_transit' && 'Notification' in window && <button className="button button-outline" onClick={()=>Notification.requestPermission().catch(()=>{})}>Enable arrival notifications</button>}
    {rating && <p>Driver rating: {rating.average ?? 'Not rated'} ({rating.count} reviews)</p>}
    {booking.status==='in_transit' && eta && <p>Estimated remaining: {eta.remaining_estimated_km} km · ETA: {eta.eta_minutes ?? 'Unavailable'} {eta.eta_minutes != null && 'min'} {eta.near_estimated_arrival && '· Near estimated arrival'} ({eta.route_verified ? "configured road route" : "not road-routed"})</p>}
    {['in_transit','delivered','completed','loading_verified'].includes(booking.status) && <button className="button button-outline" onClick={receipt}>Download internal trip PDF</button>}
    {role==='customer' && booking.status==='completed' && <form onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void post(base+'/feedback',{rating:Number(d.get('rating')),comment:d.get('comment')})}}><label>Rate driver<select name="rating">{[5,4,3,2,1].map(n=><option key={n}>{n}</option>)}</select></label><label>Review<textarea name="comment" maxLength="1000"/></label><button className="button button-outline">Submit review</button></form>}
    <form onSubmit={e=>{e.preventDefault();void post(base+'/disputes',{reason:new FormData(e.currentTarget).get('reason')})}}><label>Report a dispute<textarea name="reason" minLength="10" maxLength="2000" required/></label><button className="button button-outline">Submit dispute</button></form>
    {disputes.map(d=><p key={d.id}>Dispute #{d.id}: {d.status} — {d.reason}</p>)}
    {role==='customer' && ['accepted','awaiting_loading'].includes(booking.status) && <form onSubmit={e=>{e.preventDefault();const d=new FormData(e.currentTarget);void post('/api/demo/services',{kind:'insurance',booking_id:booking.id,amount:Number(d.get('value')),coverage:Number(d.get('coverage'))})}}><label>Declared cargo value (₹)<input name="value" type="number" min="1" required/></label><label>Demo coverage<select name="coverage"><option>50</option><option>60</option></select></label><button className="button button-outline">Record demo coverage</button></form>}
    {role==='customer' && ['delivered','completed'].includes(booking.status) && <form onSubmit={e=>{e.preventDefault();void post('/api/demo/services',{kind:'claim',booking_id:booking.id,note:new FormData(e.currentTarget).get('note')})}}><label>Demo insurance claim<textarea name="note" required maxLength="2000"/></label><button className="button button-outline">Submit demo claim</button></form>}
    <p><a href="tel:112">Call emergency services (112 in India)</a> · TruckLink does not dispatch assistance.</p>
    <p role="status">{result}</p><small>Insurance and financial features are academic simulations, not actual policies or transactions.</small>
  </section>
}

function DemoOtpLogin({onLogin}) {
  const [enabled,setEnabled]=useState(false)
  const [identity,setIdentity]=useState(null)
  const [identifier,setIdentifier]=useState('')
  useEffect(()=>{api('/api/auth/demo-config').then(x=>setEnabled(x.enabled)).catch(()=>{})},[])
  const [challenge,setChallenge]=useState(null)
  const [result,setResult]=useState('')
  async function submit(e){
    e.preventDefault()
    const values=Object.fromEntries(new FormData(e.currentTarget))
    try{
      if(!challenge){setChallenge(await api('/api/auth/demo-otp/request',{method:'POST',body:JSON.stringify({...values,password:values.password||null})}));setResult('Local demo code returned. No SMS or email was sent.')}
      else{onLogin(await api('/api/auth/demo-otp/verify',{method:'POST',body:JSON.stringify({challenge_id:challenge.challenge_id,code:values.code})}))}
    }catch(err){setResult(err.message)}
  }
  async function provision(role){try{const x=await api('/api/auth/demo-account',{method:'POST',body:JSON.stringify({role})});setIdentity(x);setIdentifier(x.email);setChallenge(null);setResult('Synthetic identity created; no real email or phone is used.')}catch(err){setResult(err.message)}}
  if(!enabled)return null
  return <section className="panel"><h2>Local OTP sign-in demo</h2><p>Use a new synthetic account without a password. Existing accounts still require their password.</p><button onClick={()=>provision('customer')}>New demo customer</button> <button onClick={()=>provision('driver')}>New demo driver</button>
  {identity&&<p><button onClick={()=>setIdentifier(identity.email)}>Use demo email</button> <button onClick={()=>setIdentifier(identity.phone)}>Use demo phone</button></p>}<form onSubmit={submit}>
    {!challenge?<><label>Phone or email<input name="identifier" value={identifier} onChange={e=>setIdentifier(e.target.value)} required/></label><label>Password (existing accounts only)<input name="password" type="password"/></label></>:<><p>Demo code: {challenge.demo_code}</p><label>Code<input name="code" pattern="[0-9]{6}" required/></label></>}
    <button className="button button-outline">{challenge?'Verify demo code':'Request demo code'}</button>
  </form><p role="status">{result}</p></section>
}
function AdminReview({token}) {
  const [data,setData]=useState(null)
  const [result,setResult]=useState('')
  const load=()=>api('/api/admin/review',{token}).then(setData).catch(()=>setData(null))
  useEffect(()=>{void load()},[token])
  if(!data)return null
  async function decide(e,kind,id){
    e.preventDefault()
    const body=Object.fromEntries(new FormData(e.currentTarget))
    try{await api(`/api/admin/review/${kind}/${id}`,{token,method:'PATCH',body:JSON.stringify(body)});setResult('Review recorded');void load()}catch(err){setResult(err.message)}
  }
  return <section className="panel"><h2>Administrative sandbox reviews</h2>
    {(data.mileage || []).map(d=><form key={d.id} onSubmit={async e=>{e.preventDefault();const values=new FormData(e.currentTarget);try{await api(`/api/admin/mileage/${d.id}`,{token,method:'POST',body:JSON.stringify({reviewed_km:Number(values.get('km')),note:values.get('note')})});setResult('Sandbox mileage settlement recorded');void load()}catch(err){setResult(err.message)}}}><p>Mileage review: {d.tracking_number} · Estimated {d.estimated_km} km</p><label>Independently reviewed distance (km)<input name="km" type="number" min="0.001" max="10000" step="any" required/></label><label>Evidence and review reason<textarea name="note" minLength="10" maxLength="1000" required/></label><button className="button button-outline">Finalize simulated ledger</button></form>)}
    {data.disputes.map(d=><div key={d.id}><p>Dispute #{d.id}: {d.reason} — {d.status}</p>{d.status==='open'&&<form onSubmit={e=>decide(e,'dispute',d.id)}><input name="status" type="hidden" value="resolved"/><label>Resolution note<input name="note" required minLength="3"/></label><button>Resolve</button></form>}</div>)}
    {data.services.map(d=><div key={d.id}><p>{d.kind} #{d.id}: {d.status}</p>{['demo_review_requested','demo_claim_submitted'].includes(d.status)&&<form onSubmit={e=>decide(e,'service',d.id)}><select name="status"><option>approved</option><option>rejected</option></select><label>Review note<input name="note" required minLength="3"/></label><button>Record decision</button></form>}</div>)}
    <p role="status">{result}</p>
  </section>
}
export default App
