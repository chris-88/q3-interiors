// Links to the Q3 estimating tool (est.q3interiors.ie, repo chris-88/q3-estimates). Only the
// enquiry id travels in a link; the tool fetches what it needs for staff through the bridge
// (supabase/functions/estimates-bridge, docs/estimates-bridge.md).
export const ESTIMATES_URL = 'https://est.q3interiors.ie'

/** Q3 Estimates' admin screen for the tradesmen using it (admins only). */
export const TRADERS_URL = `${ESTIMATES_URL}/#/admin/traders`

/** Start an estimate for this enquiry. */
export const newEstimateUrl = (enquiryId: string) =>
  `${ESTIMATES_URL}/#/new?enquiry=${encodeURIComponent(enquiryId)}`
/** An estimate's status page. */
export const estimateStatusUrl = (estimateId: string) =>
  `${ESTIMATES_URL}/#/estimates/${encodeURIComponent(estimateId)}`
/** Revise an estimate. */
export const estimateEditUrl = (estimateId: string) => `${estimateStatusUrl(estimateId)}/edit`

/** The current estimate's id in the tool, when it was sent from there. */
export function toolEstimateId(
  estimates: { sent_at: string; source?: string; external_id?: string | null }[],
): string | null {
  const current = [...estimates].sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at))[0]
  return current?.source === 'q3-estimates' && current.external_id ? current.external_id : null
}
