import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { EduTrackProvider } from "./hooks/edu-track";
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
  title: "Tuition360 · Student journey operations",
  description: "A calm professional workspace for screening, curriculum delivery, reviews, and parent reports.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <EduTrackProvider>
          {process.env.NODE_ENV === "development" ? (
            <>
              <Script crossOrigin="anonymous" src="//unpkg.com/react-grab/dist/index.global.js" strategy="beforeInteractive" />
              <Script crossOrigin="anonymous" src="//unpkg.com/react-scan/dist/auto.global.js" strategy="beforeInteractive" />
            </>
          ) : null}
          {children}
        </EduTrackProvider>
      </body>
    </html>
  );
}
