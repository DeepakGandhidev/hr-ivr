/**
 * Google Tag Manager, for the public pages only (signup). The logged-in
 * portal is deliberately not tagged: its pages carry candidate names and
 * hiring details, which have no business in analytics.
 *
 * The marketing site (sparsh160/pratibha) loads the same container on every
 * page; GA4 and its events are configured in the container.
 */

export const GTM_ID = "GTM-5ZPP9D8K";

/** The standard GTM loader, inlined by next/script. */
export const GTM_SNIPPET = `
(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});
var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';
j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${GTM_ID}');
`;

type DataLayerWindow = Window & { dataLayer?: Record<string, unknown>[] };

/** Push a GTM event. Before GTM has loaded is fine: it reads the queue on start. */
export function track(event: string, params: Record<string, unknown> = {}): void {
  if (typeof window === "undefined") return;
  const w = window as DataLayerWindow;
  w.dataLayer = w.dataLayer || [];
  w.dataLayer.push({ event, ...params });
}
