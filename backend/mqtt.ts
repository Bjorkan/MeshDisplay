import mqtt from 'mqtt'
import type {Snapshot} from '../src/shared/types'
import {config} from './config'
import {ingest} from './database'
import {parseMessage} from './protocol'
export function startMqtt(onChange: () => void) {
  let state: Snapshot['broker'] = config.MQTT_URL ? 'connecting' : 'unconfigured'
  const set = (v: typeof state) => {
    state = v
    onChange()
  }
  if (!config.MQTT_URL) return {state: () => state, stop: async () => {}}
  const client = mqtt.connect(config.MQTT_URL, {
    username: config.MQTT_USERNAME || undefined,
    password: config.MQTT_PASSWORD || undefined,
    reconnectPeriod: 3000,
    connectTimeout: 15000,
    clean: true,
    rejectUnauthorized: true,
    resubscribe: false,
  })
  client.on('connect', () =>
    client.subscribe(config.MQTT_TOPIC, {qos: config.MQTT_QOS as 0 | 1}, (error, granted) => {
      if (error || !granted?.length || granted.some((g) => g.qos > 1)) {
        console.error('MQTT subscription rejected')
        set('offline')
      } else set('connected')
    }),
  )
  client.on('reconnect', () => set('connecting'))
  client.on('close', () => set('offline'))
  client.on('offline', () => set('offline'))
  client.on('error', () => console.error('MQTT connection error'))
  client.on('message', (topic, bytes, packet) => {
    if (packet.retain && topic.endsWith('/packets')) return
    const m = parseMessage(topic, bytes)
    if (!m) return
    try {
      ingest(m, Date.now(), Boolean(packet.retain))
      onChange()
    } catch {
      console.error('Reception persistence failed')
    }
  })
  return {state: () => state, stop: () => client.endAsync(true).then(() => {})}
}
