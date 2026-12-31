import type { Metadata } from "next";
import { Suspense } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SignedInCommandPalette } from "@/features/command-palette/signed-in-palette";
import { AppAnalyticsGate } from "@/lib/product-analytics/app-analytics-gate";

/** App pages never belong in search results. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Full-viewport layout for a single note / canvas / stack / project.
 * No auth redirect here: "anyone with the link" items open signed-out, and
 * each page gates on the API's answer (see lib/load-or-gate). Signed in,
 * ⌘K opens the palette here too, and items opened here count as recent.
 */
export default function FocusLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider>
      <div className="h-svh w-screen overflow-hidden">{children}</div>
      <AppAnalyticsGate />
      <Suspense fallback={null}>
        <SignedInCommandPalette />
      </Suspense>
    </TooltipProvider>
  );
}
