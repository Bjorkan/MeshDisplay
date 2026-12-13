# MeshDisplay

A single-container, self-hosted MeshCore observer display for clubs and public screens. Independent of RF Party and Beacon. Bun, TypeScript, TanStack Start/Router/Query, React Three Fiber, SQLite and MQTT.js.

## Development preview

This is an initial implementation, not a production release. The geographic scene currently uses a flat local grid, not real terrain, roads or buildings. No simulated nodes or traffic are injected.

```sh
cp .env.example .env
# Edit .env to configure your existing broker and site.
docker compose up --build -d
```

Open http://localhost:3000/?kiosk=true. One container and one named volume. No broker or separate database is deployed. Leave MQTT_URL empty to inspect the empty UI without a broker. Use a subscriber-only account; do not reuse observer publishing credentials. Do not expose this unauthenticated display/API directly to the internet.

For development: `bun install`, then `bun run backend` and `bun run dev` in two terminals. Production uses a single Bun process and port.

## MQTT contract

Based on [agessaman/MeshCore observer-firmware](https://github.com/agessaman/MeshCore/tree/observer-firmware):
- [MQTTPayloadBuilder.cpp](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/helpers/MQTTPayloadBuilder.cpp): packets, status, neighbors payloads.
- [MQTTTopicRouter.h](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/helpers/MQTTTopicRouter.h): standard topic routing.
- [Packet.h](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/Packet.h), [Packet.cpp](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/Packet.cpp), [Mesh.cpp](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/Mesh.cpp) and [AdvertDataHelpers.h](https://github.com/agessaman/MeshCore/blob/observer-firmware/src/helpers/AdvertDataHelpers.h): wire frame and signed advert layout.

The default subscription is `meshcore/#` (all descendant topics). The application only processes supported message types and ignores unrelated or unsupported payloads. Standard topics: meshcore/{iata}/{device_id}/{packets|status|neighbors|raw}. The parser currently requires a full 32-byte device public key. Alternative custom topic layouts and JWT subscriber authentication are not implemented. Firmware presets are not subscriber credentials.

RX packet reports contain uppercase hex raw, hash, packet_type and lengths as strings, optional SNR/RSSI, and direct-route path (when present). Flood paths are decoded from raw bytes. TX and raw topics are ignored to avoid double counting. Deduplication is per observer and identical wire frame within 2 seconds; receptions are not globally unique packets. Packet hashes are preserved as metadata, not trusted as identity. Status does not provide coordinates. Neighbor reports use full public keys and nullable age; truncated lists are not treated as complete.

Only verified infrastructure adverts (repeater/room) are mapped by default. Explicit observer positions may be supplied in OBSERVER_POSITIONS as JSON keyed by 64-character public key, with lat and lon fields. Never guess a position. Direct-advert links represent zero-hop received adverts; unique prefix last-hop matches are inferred; neighbor reports are separate. No messages are decrypted and raw packet contents are not persisted or sent to browsers.

## Next milestones

- Real terrain tiles and OSM vector layers with attribution and caching.
- TanStack DB live collections and Pacer integration after validating streaming semantics.
- TanStack Form-based configuration, Table/Virtual diagnostics.
- Site-local traffic metrics, robust path resolution, replay, configurable cameras.
- Verified subscriber auth and live broker compatibility, lockfile, release images, long-running tests.

CI exercises protocol fixtures, build, type check and container startup. A separate required-to-pass live MQTT job runs on pushes to dev/main, pull requests and manual dispatch, independently of the frontend build. It starts the real Bun backend with a fresh SQLite database, connects to Meshat's public subscriber endpoint (mqtts://mqtt.meshat.se:8883, public username/password msh/msh), requires successful TLS authentication and subscription, waits up to five minutes for a fresh decoded RX packet after WebSocket readiness, verifies its API representation and SQLite persistence, and checks WebSocket notifications. It never publishes MQTT messages or logs packet contents. A broker outage, subscription rejection or absence of valid live traffic fails this integration job; it does not silently skip. Production MQTT settings remain configurable and are not changed by CI.
