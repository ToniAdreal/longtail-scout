import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "LongTail Scout — Solana long-tail scouting agent",
  description:
    "An autonomous scouting agent for Solana long-tail assets. CoinGecko market data, GeckoTerminal DEX liquidity and read-only Solana RPC activity, scored on liquidity authenticity, volatility anomaly and onchain activity match.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className}>{children}</body>
    </html>
  );
}
