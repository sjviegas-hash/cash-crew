import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Cash Crew · Today",
  description: "Friday working-capital briefing for small businesses",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <nav className="app-nav" aria-label="Main">
          <Link href="/" className="app-brand">
            Cash Crew
          </Link>
          <Link href="/">Today</Link>
          {/* Plain link: /network ships on the Network branch. */}
          <a href="/network">Network</a>
        </nav>
        {children}
      </body>
    </html>
  );
}
