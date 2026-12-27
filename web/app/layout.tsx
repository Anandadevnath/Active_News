import type { Metadata } from "next";
import { Geist, Newsreader } from "next/font/google";

import "./globals.css";
import { LoadingScreen } from "@/components/LoadingScreen";

const sans = Geist({ variable: "--font-geist", subsets: ["latin"] });
const serif = Newsreader({ variable: "--font-newsreader", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Active News",
  description: "Everything being posted right now on YouTube, Hacker News, 4chan, X, Bluesky, Mastodon, Lemmy and news sites, on every interest, in one feed.",
};

// The HTML carries the normal feed. A reader who asked for something else (a shared search, saved topics, a filter kept
// across a reload, a feed without the stories already seen) must not see it flash by first: it stays hidden until the app has put their view in its place.
const OWN_VIEW = `try{if(new URLSearchParams(location.search).get("q")||history.state?.view||(localStorage.getItem("active-news:custom-feed")||"[]")!=="[]"||(localStorage.getItem("active-news:seen:v1")||"[]")!=="[]")document.documentElement.dataset.ownView="1"}catch{}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // the Active News reader extension marks <html> before React loads; that one attribute is expected to differ
    <html suppressHydrationWarning lang="en" className={`${sans.variable} ${serif.variable} scheme-dark [scrollbar-color:rgb(255_255_255/0.2)_transparent]`}>
      <body className="min-h-dvh bg-ink font-sans text-[15px] leading-normal text-zinc-100 antialiased selection:bg-sky-400/30 selection:text-white">
        <script dangerouslySetInnerHTML={{ __html: OWN_VIEW }} />
        {/* over the hidden feed until the app has put this reader's view in place */}
        <LoadingScreen className="fixed inset-0 z-50 hidden justify-center bg-ink [html[data-own-view]_&]:flex" />
        {children}
      </body>
    </html>
  );
}
