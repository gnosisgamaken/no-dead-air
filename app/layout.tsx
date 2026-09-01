import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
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
  applicationName: "NO DEAD AIR!",
  title: "NO DEAD AIR!",
  description:
    "Build the song. Save the signal. A hardware-native rhythm game for rabbit r1.",
  other: {
    "codex-preview": "development",
  },
  icons: {
    icon: {
      url: "/assets/squelch-companion-v1.png",
      type: "image/png",
      sizes: "512x512",
    },
    shortcut: "/assets/squelch-companion-v1.png",
    apple: {
      url: "/assets/squelch-companion-v1.png",
      type: "image/png",
      sizes: "512x512",
    },
  },
  openGraph: {
    title: "NO DEAD AIR!",
    description:
      "Build the song. Save the signal. A hardware-native rhythm game for rabbit r1.",
    images: [
      {
        url: "https://no-dead-air.demarche.chatgpt.site/assets/squelch-companion-v1.png",
        width: 512,
        height: 512,
        alt: "Squelch, the NO DEAD AIR radio companion",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "NO DEAD AIR!",
    description: "Build the song. Save the signal.",
    images: [
      "https://no-dead-air.demarche.chatgpt.site/assets/squelch-companion-v1.png",
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#090b0f",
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
        {children}
      </body>
    </html>
  );
}
