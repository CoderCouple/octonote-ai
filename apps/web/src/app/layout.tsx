import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { UpgradeDialog } from "@/features/billing";
import { SupportBanner } from "@/features/support/support-banner";
import { READER_FONT_VARIABLES } from "@/features/notes/typography/fonts";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";
import { QueryProvider } from "@/providers/query-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
};

/**
 * The desktop app (apps/desktop) adds "OctonoteDesktop/<version>" to its user
 * agent. Marks <html> with `octonote-desktop`, plus `octonote-desktop-mac` on
 * macOS, where the window's traffic lights sit over the top-left corner.
 */
const DESKTOP_CLASS_SCRIPT = `(function(){try{var u=navigator.userAgent;if(u.indexOf("OctonoteDesktop")<0)return;var c=document.documentElement.classList;c.add("octonote-desktop");if(u.indexOf("Macintosh")>=0)c.add("octonote-desktop-mac")}catch(e){}})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={READER_FONT_VARIABLES}>
      <head>
        {/* Bing reads the language from this as well as from lang="en". */}
        <meta httpEquiv="content-language" content="en" />
        {/* Before first paint, so the traffic-light padding (globals.css) never jumps in. */}
        <script dangerouslySetInnerHTML={{ __html: DESKTOP_CLASS_SCRIPT }} />
      </head>
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <QueryProvider>
            {children}
            <Toaster position="top-center" richColors closeButton />
            <UpgradeDialog />
            <SupportBanner />
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
