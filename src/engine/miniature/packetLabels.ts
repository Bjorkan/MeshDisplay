import * as THREE from 'three'
import {packetLabel} from '../../shared/packetMetadata'
import type {Node, TrafficEvent} from '../../shared/types'
import type {Quality} from '../../shared/quality'

export type ScreenBox = {left: number; top: number; right: number; bottom: number}

type Candidate = {
  ref: string
  text: string
  preview?: string
  x: number
  y: number
  opacity: number
  priority: number
  position: THREE.Vector3
}

function overlaps(a: ScreenBox, b: ScreenBox) {
  return (
    a.left < b.right + 4 && a.right + 4 > b.left && a.top < b.bottom + 4 && a.bottom + 4 > b.top
  )
}

/** A small DOM pool driven by the actual packet renderer samples. It never
 * creates its own timeline, and labels can disappear without hiding packets. */
export class PacketLabels {
  private readonly pool: HTMLDivElement[] = []
  private readonly candidates: Candidate[] = []
  private readonly projected = new THREE.Vector3()
  private readonly ray = new THREE.Vector3()
  private nodes: Node[] | undefined
  private names = new Map<string, string>()
  private width = 0
  private height = 0
  private budget = 0
  private subject: string | undefined
  private publicChat = false
  private textScale = 1
  count = 0

  constructor(
    private readonly host: HTMLDivElement,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly ground: (x: number, z: number) => number | null,
  ) {}

  begin(
    nodes: Node[],
    enabled: boolean,
    quality: Quality,
    subject?: string,
    publicChat = false,
    textScale = 1,
  ) {
    this.candidates.length = 0
    this.width = this.host.clientWidth
    this.height = this.host.clientHeight
    this.budget = !enabled ? 0 : quality === 'performance' ? 3 : quality === 'balanced' ? 5 : 8
    if (textScale >= 2) this.budget = Math.min(this.budget, 3)
    this.subject = subject
    this.publicChat = publicChat
    this.textScale = textScale
    if (nodes !== this.nodes) {
      this.nodes = nodes
      this.names = new Map(nodes.map((node) => [node.id, node.name]))
    }
  }

  sample(event: TrafficEvent, position: THREE.Vector3, t: number, extent: number) {
    if (!this.budget || t < 0.12 || t > 0.88) return
    const p = this.projected.copy(position).project(this.camera)
    if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return
    const text = packetLabel(event, (id) => this.names.get(id))
    const preview =
      this.publicChat && event.payloadType === 5
        ? event.metadata?.publicMessage?.preview
        : undefined
    const priority =
      Number(!!event.metadata?.sender || !!event.metadata?.recipient) * 2 +
      Number(event.from === this.subject || event.to === this.subject) * 4 +
      1 -
      Math.abs(t - 0.5)
    this.candidates.push({
      ref: event.packetRef ?? event.id,
      text,
      preview,
      x: ((p.x + 1) * this.width) / 2,
      y: ((1 - p.y) * this.height) / 2 - extent / 2 - 5,
      opacity: Math.min(1, (t - 0.12) / 0.13, (0.88 - t) / 0.13),
      priority,
      position: position.clone(),
    })
  }

  render(avoid: ScreenBox[]) {
    const used = new Set<string>()
    this.count = 0
    this.candidates.sort((a, b) => b.priority - a.priority || a.ref.localeCompare(b.ref))
    for (const candidate of this.candidates) {
      if (this.count >= this.budget) break
      if (used.has(candidate.ref)) continue
      const width = Math.min(
        this.width - 12,
        (candidate.preview ? 250 : Math.min(240, Math.max(50, candidate.text.length * 8 + 12))) *
          this.textScale,
      )
      const labelHeight = (candidate.preview ? 64 : 20) * this.textScale
      const box = {
        left: candidate.x - width / 2,
        right: candidate.x + width / 2,
        top: candidate.y - labelHeight,
        bottom: candidate.y,
      }
      if (box.left < 4 || box.right > this.width - 4 || box.top < 4 || box.bottom > this.height - 4)
        continue
      if (avoid.some((other) => overlaps(box, other))) continue
      let occluded = false
      for (let i = 1; i < 6; i++) {
        const p = this.ray.copy(this.camera.position).lerp(candidate.position, i / 6)
        const height = this.ground(p.x, p.z)
        if (height !== null && height > p.y + 2) {
          occluded = true
          break
        }
      }
      if (occluded) continue
      let label = this.pool[this.count]
      if (!label) {
        label = document.createElement('div')
        label.className = 'packet-label'
        this.host.append(label)
        this.pool.push(label)
      }
      const key = JSON.stringify([candidate.text, candidate.preview])
      if (label.dataset.contentKey !== key) {
        label.dataset.contentKey = key
        if (candidate.preview) {
          const title = document.createElement('strong')
          title.textContent = candidate.text
          const preview = document.createElement('span')
          preview.textContent = candidate.preview
          label.replaceChildren(title, preview)
        } else label.textContent = candidate.text
      }
      label.classList.toggle('packet-chat', Boolean(candidate.preview))
      label.style.width = width + 'px'
      label.style.opacity = candidate.opacity.toFixed(2)
      label.style.transform =
        'translate(' +
        Math.round(candidate.x) +
        'px,' +
        Math.round(candidate.y) +
        'px) translate(-50%,-100%)'
      label.hidden = false
      used.add(candidate.ref)
      avoid.push(box)
      this.count++
    }
    for (let i = this.count; i < this.pool.length; i++) this.pool[i].hidden = true
  }

  dispose() {
    for (const label of this.pool) label.remove()
    this.pool.length = 0
    this.candidates.length = 0
    this.names.clear()
  }
}
