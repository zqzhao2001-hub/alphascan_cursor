import type { Metadata } from "next";
import "./globals.css";
import SiteNav from "@/components/SiteNav";

export const metadata: Metadata = {
  title: "AlphaScan AI",
  description: "AI Web3 Token Decision Assistant",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh" suppressHydrationWarning>
      <head>
        {/* Avoid theme flash before React hydrates */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("theme");if(t==="dark")document.documentElement.classList.add("dark");var l=localStorage.getItem("locale");if(l==="en"||l==="zh")document.documentElement.lang=l;}catch(e){}})();`,
          }}
        />
      </head>
      <body className="bg-cream text-ink min-h-screen transition-colors duration-300">
        <SiteNav />
        <main>{children}</main>
      </body>
    </html>
  );
}
