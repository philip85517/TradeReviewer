import type { Metadata } from "next";
import { headers } from "next/headers";
import { COLOR_SCHEME_BOOT_SCRIPT } from "./components/chart/color-scheme-hint";
import { readServerColorScheme } from "./components/chart/color-scheme-server";
import { ChartSettingsBootstrap } from "./components/chart/chart-settings-bootstrap";
import { AppShell } from "./components/shell/app-shell";
import { ToastProvider } from "./components/ui/toast-provider";
import { THEME_BOOT_SCRIPT } from "./components/theme/theme";
import "./globals.css";
import "./fonts.css";


export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") ??
    requestHeaders.get("host") ??
    "localhost:3000";
  const hostname = new URL(`http://${host}`).hostname;
  const rawHostname = host.split(":")[0];
  const ipv4Parts = rawHostname.split(".");
  const isIpv4Loopback =
    ipv4Parts.length === 4 &&
    ipv4Parts[0] === "127" &&
    ipv4Parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  const isLoopback = hostname === "localhost" || hostname === "[::1]" || isIpv4Loopback;
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (isLoopback ? "http" : "https");
  const metadataBase = new URL(`${protocol}://${host}`);
  const title = "TradeReview — 历史交易复盘";
  const description =
    "导入券商成交，遮蔽未来行情，逐根复盘每一次真实决策。";
  const image = new URL("/og.png", metadataBase).href;

  return {
    metadataBase,
    title,
    description,
    icons: {
      icon: "/favicon.svg",
      shortcut: "/favicon.svg",
    },
    openGraph: {
      title,
      description,
      images: [{ url: image, width: 1731, height: 909 }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const colorScheme = readServerColorScheme();
  return (
    <html lang="zh-CN" data-theme="dark" data-color-scheme={colorScheme} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_BOOT_SCRIPT }} />
      </head>
      <body
        className="antialiased"
      >
        <ToastProvider>
          <ChartSettingsBootstrap />
          <AppShell>{children}</AppShell>
        </ToastProvider>
      </body>
    </html>
  );
}
