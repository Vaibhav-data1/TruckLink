export const DEMO_BOOKING = Object.freeze({
  id: 'demo-pune-mumbai',
  tracking_number: `TL-${new Date().getFullYear()}-DEMO0001`,
  pickup: 'Pune, Maharashtra',
  destination: 'Mumbai, Maharashtra',
  mode: 'simulated',
})

export const DEMO_ROUTE = Object.freeze([
  { latitude: 18.5204, longitude: 73.8567 },
  { latitude: 18.565, longitude: 73.78 },
  { latitude: 18.61, longitude: 73.7 },
  { latitude: 18.655, longitude: 73.62 },
  { latitude: 18.7, longitude: 73.54 },
  { latitude: 18.75, longitude: 73.45 },
  { latitude: 18.81, longitude: 73.35 },
  { latitude: 18.88, longitude: 73.22 },
  { latitude: 18.96, longitude: 73.08 },
  { latitude: 19.076, longitude: 72.8777 },
].map((point) => Object.freeze(point)))

export function demoLocationAt(step) {
  const index = Math.max(0, Math.min(step, DEMO_ROUTE.length - 1))
  return {
    ...DEMO_ROUTE[index],
    id: index + 1,
    accuracy: 8,
    speed: 11,
    heading: 42,
  }
}
