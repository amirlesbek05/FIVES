import { Suspense } from "react";
import "./globals.css";
import Nav from "./components/Nav";
import PageBar from "./components/PageBar";
import Nudger from "./components/Nudger";

export const metadata = {
  title: "FIVES",
  description: "FIVES — Fully Integrated Virtual Executive System",
};

// One app window floating on a soft backdrop: sidebar on the left, the page on the right.
export default function RootLayout({ children }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="h-full">
        <div className="h-screen md:p-6">
          <div className="mx-auto flex h-full max-w-[1320px] flex-col overflow-hidden bg-zinc-950 md:flex-row md:rounded-[22px] md:border md:border-white/[0.07] md:shadow-[0_40px_120px_-30px_rgba(0,0,0,0.8)]">
            <Suspense fallback={<div className="hidden w-[290px] shrink-0 md:block" />}>
              <Nav />
            </Suspense>
            <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
              <Suspense fallback={<div className="h-16" />}>
                <PageBar />
              </Suspense>
              {children}
            </div>
          </div>
        </div>
        <Suspense fallback={null}>
          <Nudger />
        </Suspense>
      </body>
    </html>
  );
}
