import { type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Queue slip for the 80 mm printer; shown on paper only. Sits outside the app root so the page behind it takes no paper. */
export function TicketPaper({ children }: { children: ReactNode }) {
  return createPortal(
    <div className="kticket" aria-hidden="true">
      <style>{`@media print{@page{margin:3mm}
        html,body{background:#fff!important}
        body:not(:has(.certmodal))>*:not(.kticket){display:none!important}
        body:not(:has(.certmodal))>.kticket{display:block!important;width:74mm}}`}</style>
      {children}
    </div>,
    document.body,
  )
}
