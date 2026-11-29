import type { Metadata } from "next";
import { Geist, Geist_Mono, Hedvig_Letters_Serif } from "next/font/google";
import Link from "next/link";
import NavLinks from "./nav-links";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const hedvigSerif = Hedvig_Letters_Serif({
  variable: "--font-hedvig-serif",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  title: "Cash Crew · Today",
  description: "Friday working-capital briefing for small businesses",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className={`${geistSans.variable} ${geistMono.variable} ${hedvigSerif.variable}`}>
      <body>
        <nav className="app-nav" aria-label="Main">
          <Link href="/" className="app-brand">
            Cash Crew
          </Link>
          <NavLinks />
        </nav>
        {children}
      </body>
    </html>
  );
}
