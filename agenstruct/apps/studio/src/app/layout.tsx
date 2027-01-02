import type { Metadata, Viewport } from "next";
// Self-hosted variable fonts (Fontsource): woff2 files bundled with
// the app, no runtime fetch — the production build stays offline-safe.
// NOTE: next/font/google is intentionally NOT used. The build VM cannot
// reach fonts.googleapis.com.
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/inter";
import "./globals.css";

export const viewport: Viewport = {
  themeColor: "#0b1020",
  width: "device-width",
  initialScale: 1,
};

// NOTE: next/font/google is intentionally NOT used. The build VM cannot
// reach fonts.googleapis.com, and the landing page must build offline.
// Typography uses self-hosted Fontsource variable fonts (see imports
// above) with the system stack as fallback.


export const metadata: Metadata = {
  title: "Agenstruct · Design the harness. Own the code. Prove it works.",
  description:
    "Design, integrate and evaluate reliable AI agent harnesses. Compose runtime infrastructure visually, generate Python you own, and prove your agent's reliability through reproducible experiments.",
  metadataBase: new URL("https://agenstruct.dev"),
  icons: { icon: "/agenstruct.svg" },
  openGraph: {
    title: "Agenstruct · Design the harness. Own the code. Prove it works.",
    description:
      "An open-source, local-first visual IDE for building, integrating and evaluating AI agent harnesses.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        {children}
      </body>
    </html>
  );
}
