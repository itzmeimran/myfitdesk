import type { Metadata, Viewport } from "next";
import { Archivo_Black, Space_Grotesk } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import { PageTracker } from "@/features/visitor-tracking/PageTracker";
import { PLATFORM_GYM_ID } from "@/features/visitor-tracking/constants";

const archivoBlack = Archivo_Black({
  variable: "--font-archivo-black",
  weight: "400",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  colorScheme: "only light",
};

export const metadata: Metadata = {
  title: "MyFitDesk",
  description: "Gym management for owners and staff.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${archivoBlack.variable} ${spaceGrotesk.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-sand text-ink">
        {children}
        <PageTracker gymId={PLATFORM_GYM_ID} />
        <SpeedInsights />
      </body>
    </html>
  );
}
