import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pandora",
  description: "Professional video annotation platform for AI copilot training",
  icons: {
    icon: "/icon.svg",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-[var(--background)] text-[var(--text-primary)] antialiased">
        {children}
      </body>
    </html>
  );
}
