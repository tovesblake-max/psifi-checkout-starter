import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PsiFi Hosted Checkout · Live Demo",
  description:
    "A working, end-to-end PsiFi checkout integration. Real session creation, real hosted payment page, real webhook with Svix signature verification — built on Next.js 15.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
