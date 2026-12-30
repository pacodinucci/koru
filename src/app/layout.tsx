import type { Metadata } from "next";
import localFont from "next/font/local";
import "@fontsource/fira-sans/400.css";
import "@fontsource/fira-sans/500.css";
import "@fontsource/fira-sans/600.css";
import "@fontsource/fira-sans/700.css";

import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { WhatsAppFloatingButton } from "@/components/whatsapp-floating-button";
import { env } from "@/lib/env";

import "./globals.css";

const geistSans = localFont({
  src: "./fonts/geist-latin-wght-normal.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  style: "normal",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin-wght-normal.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  style: "normal",
  display: "swap",
});

const montserrat = localFont({
  src: "./fonts/montserrat-latin-wght-normal.woff2",
  variable: "--font-montserrat",
  weight: "400 700",
  style: "normal",
  display: "swap",
});

const nunito = localFont({
  src: "./fonts/nunito-latin-wght-normal.woff2",
  variable: "--font-nunito",
  weight: "400 700",
  style: "normal",
  display: "swap",
});

const lato = localFont({
  src: [
    { path: "./fonts/lato-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/lato-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-lato",
  display: "swap",
});

const robotoCondensed = localFont({
  src: "./fonts/roboto-condensed-latin-wght-normal.woff2",
  variable: "--font-roboto-condensed",
  weight: "400 700",
  style: "normal",
  display: "swap",
});

const indieFlower = localFont({
  src: "./fonts/indie-flower-latin-400-normal.woff2",
  variable: "--font-indie-flower",
  weight: "400",
  style: "normal",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(env.APP_URL ?? env.BETTER_AUTH_URL),
  title: "Koru",
  description: "Koru OSA. Tepoztlán.",
  verification: {
    google: "UDUOf2t_5Nd1NTBMD7dBC6llOi9I2yoDjfZx2bP1r8M",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${montserrat.variable} ${nunito.variable} ${lato.variable} ${robotoCondensed.variable} ${indieFlower.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ToastProvider>
          <TooltipProvider>
            {children}
            <WhatsAppFloatingButton />
          </TooltipProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
