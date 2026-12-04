import { AUTH_COPY_PREFIXES, copyFor } from "@/lib/copy";
import { CopyProvider } from "@/lib/copy-client";
import Script from "next/script";
import { GTM_ID, GTM_SNIPPET } from "@/lib/gtm";

// The wording comes from the admin panel (Text and emails), so this screen is
// rendered per request rather than frozen at build time.
export const dynamic = "force-dynamic";

export default function AuthCopyLayout({ children }: { children: React.ReactNode }) {
  return (
    <CopyProvider copy={copyFor(AUTH_COPY_PREFIXES)}>
      {/* Google Tag Manager, for the sign_up conversion (lib/gtm.ts). */}
      <noscript>
        <iframe
          src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`}
          height="0"
          width="0"
          style={{ display: "none", visibility: "hidden" }}
        />
      </noscript>
      <Script id="gtm" strategy="afterInteractive">{GTM_SNIPPET}</Script>
      {children}
    </CopyProvider>
  );
}
