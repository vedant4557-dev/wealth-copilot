import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Toaster } from "@/components/ui/toaster";

const inter = Inter({
  subsets:  ["latin"],
  variable: "--font-inter",
  display:  "swap",
});

const playfair = Playfair_Display({
  subsets:  ["latin"],
  variable: "--font-playfair",
  display:  "swap",
});

export const metadata: Metadata = {
  title:       { default: "Wealth Copilot", template: "%s — Wealth Copilot" },
  description: "AI-native wealth intelligence for Indian mutual fund investors",
  manifest:    "/manifest.json",
  icons:       { icon: "/icon.svg", apple: "/apple-icon.png" },
  openGraph: {
    title:       "Wealth Copilot",
    description: "Bloomberg Terminal + Perplexity for Indian mutual funds",
    type:        "website",
  },
};

export const viewport: Viewport = {
  themeColor:    "#0A0A0A",
  width:         "device-width",
  initialScale:  1,
  maximumScale:  1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${playfair.variable}`} suppressHydrationWarning>
      <body className="bg-background text-foreground antialiased">
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
