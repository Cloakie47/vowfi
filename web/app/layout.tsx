import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jbmono" });

const DESCRIPTION =
  "Launch a token with a selling plan everyone can verify. The creator's share sits in a vault with no owner and sells only under the plan they signed.";

export const metadata: Metadata = {
  metadataBase: new URL("https://vowfi-five.vercel.app"),
  title: { default: "Vowfi: token launches with a selling plan you can verify", template: "%s | Vowfi" },
  description: DESCRIPTION,
  openGraph: {
    title: "Vowfi",
    description: DESCRIPTION,
    siteName: "Vowfi",
    type: "website",
  },
  twitter: { card: "summary", title: "Vowfi", description: DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: "#0f1b33",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${display.variable} ${mono.variable} h-full`}>
      <body className="min-h-full font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
