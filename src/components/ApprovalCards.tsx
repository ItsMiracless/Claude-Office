/**
 * ApprovalCards — the approval cards Elaine sends before a risky action
 * (server/approvals.js, docs/rencana-gerbang-elaine.md §5). A stack like the
 * permission cards: what the action is, what it affects, and Approve / Deny.
 *
 * The page polls GET /approvals every few seconds while it holds a UI token (a
 * read-only page has none: it shows nothing). A click POSTs the decision with
 * the card's own actionHash; the server refuses a second click, an expired
 * card, and a click that does not come from the signed-in office page.
 * Buttons are real buttons (focus ring, keyboard); the state is said in
 * words, not only by colour.
 */

import React, { useCallback, useEffect, useState } from 'react'
import '../styles/permission.css'
import '../styles/approval.css'
import { getUiToken } from '../permissions'
import { onPhoneFullPage } from '../phoneSecret'
import { officeHttpBase } from '../serverUrl'
import { useT } from '../i18n'

export interface ApprovalCardData {
  id: string
  kind: string
  action: string
  actionHash: string
  summary: string
  impact: string
  expiresAt: number
  status: 'pending' | 'approved' | 'denied' | 'expired'
}

const POLL_MS = 5000

async function fetchCards(): Promise<ApprovalCardData[] | null> {
  const uiToken = getUiToken()
  if (!uiToken || onPhoneFullPage()) return null
  try {
    const res = await fetch(`${officeHttpBase()}/approvals`, { headers: { Authorization: `Bearer ${uiToken}` }, signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const body = await res.json()
    return Array.isArray(body?.cards) ? body.cards : null
  } catch {
    return null
  }
}

async function answer(card: ApprovalCardData, decision: 'approve' | 'deny'): Promise<boolean> {
  const uiToken = getUiToken()
  if (!uiToken || onPhoneFullPage()) return false
  try {
    const res = await fetch(`${officeHttpBase()}/approval/${encodeURIComponent(card.id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${uiToken}` },
      body: JSON.stringify({ decision, actionHash: card.actionHash }),
      signal: AbortSignal.timeout(20000),
    })
    return res.ok
  } catch {
    return false
  }
}

const ApprovalCards: React.FC = () => {
  const tr = useT()
  const [cards, setCards] = useState<ApprovalCardData[]>([])
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [failed, setFailed] = useState<Set<string>>(new Set())

  const refresh = useCallback(async () => {
    const next = await fetchCards()
    if (next) setCards(next.filter(c => c.status === 'pending'))
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [refresh])

  const decide = useCallback(async (card: ApprovalCardData, decision: 'approve' | 'deny') => {
    setBusy(prev => new Set(prev).add(card.id))
    setFailed(prev => { const n = new Set(prev); n.delete(card.id); return n })
    const ok = await answer(card, decision)
    setBusy(prev => { const n = new Set(prev); n.delete(card.id); return n })
    if (ok) setCards(prev => prev.filter(c => c.id !== card.id))
    else setFailed(prev => new Set(prev).add(card.id))
    void refresh()
  }, [refresh])

  if (cards.length === 0) return null

  return (
    <div className="perm-stack approval-stack" role="region" aria-label={tr('ui.approval.ariaLabel')}>
      {cards.map(card => (
        <div key={card.id} className="perm-card approval-card" data-testid="approval-card">
          <div className="perm-head">
            <span className="perm-title">{tr('ui.approval.title', { summary: card.summary })}</span>
            <span className="perm-where">{tr(`ui.approval.kind.${card.kind.replace('-', '_')}`)}</span>
          </div>
          <div className="approval-body">
            <div><strong>{tr('ui.approval.action')}</strong> <code>{card.action}</code></div>
            <div><strong>{tr('ui.approval.impact')}</strong> {card.impact}</div>
            <div>{tr('ui.approval.expires', { time: new Date(card.expiresAt).toLocaleString() })}</div>
          </div>
          <div className="perm-actions">
            <button type="button" className="perm-btn allow" disabled={busy.has(card.id)} onClick={() => void decide(card, 'approve')}>{tr('ui.approval.approve')}</button>
            <button type="button" className="perm-btn deny" disabled={busy.has(card.id)} onClick={() => void decide(card, 'deny')}>{tr('ui.approval.deny')}</button>
          </div>
          {failed.has(card.id) && <div className="approval-error" role="alert">{tr('ui.approval.failed')}</div>}
        </div>
      ))}
    </div>
  )
}

export default ApprovalCards
