import {relationshipEvidence, type RelationshipEvidence} from '../../shared/radio'
import type {Link} from '../../shared/types'

export type ScoredLink = {
  link: RelationshipEvidence
  /** Directed records for this pair, including repeated receptions and neighbor lists. */
  evidence: RelationshipEvidence[]
  /** True when the link touches the selected station. */
  focused: boolean
  /** How many raw relations this grouped link represents. */
  multiplicity: number
}

export type LinkSelection = {
  visible: ScoredLink[]
  /** Distinct pairs omitted by the render budget. */
  hiddenCount: number
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

/**
 * Station-focused link selection (PR6).
 *
 * Groups relations by unordered node pair (recurring packets never stack
 * identical arcs), keeps the latest evidence per pair, sorts focused links
 * (touching `selectedId`) before context, and caps the rendered set so the
 * frame budget stays deterministic. `hiddenCount` is the honest overflow
 * number for UI counters and visual regression.
 */
export function selectLinks(
  links: Link[],
  selectedId: string | undefined,
  budget = 80,
): LinkSelection {
  const latest = new Map<string, {link: RelationshipEvidence; evidence: RelationshipEvidence[]}>()
  for (const link of links) {
    const key = pairKey(link.from, link.to)
    const existing = latest.get(key)
    const evidence = relationshipEvidence(link)
    if (!existing) latest.set(key, {link: evidence, evidence: [evidence]})
    else {
      existing.evidence.push(evidence)
      if (link.time >= existing.link.time) existing.link = evidence
    }
  }
  const scored: ScoredLink[] = [...latest.values()].map(({link, evidence}) => ({
    evidence,
    link,
    focused: selectedId !== undefined && (link.from === selectedId || link.to === selectedId),
    multiplicity: evidence.length,
  }))
  scored.sort((a, b) => {
    if (a.focused !== b.focused) return a.focused ? -1 : 1
    return b.link.time - a.link.time
  })
  const visible = scored.slice(0, Math.max(0, budget))
  return {visible, hiddenCount: scored.length - visible.length}
}
