import type { Metadata } from "next"
import { IBM_Plex_Mono, Inter, Source_Serif_4 } from "next/font/google"
import "leaflet/dist/leaflet.css"
import "./globals.css"
import Sidebar from "@/components/layout/Sidebar"
import TopBar from "@/components/layout/TopBar"

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" })
const serif = Source_Serif_4({ subsets: ["latin"], weight: ["600"], variable: "--font-source-serif" })
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono" })

export const metadata: Metadata = {
  title: "Open Roots",
  description: "Genealogy research workspace",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${serif.variable} ${mono.variable}`}>
      <body className="antialiased">
        <div className="flex h-screen overflow-hidden">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar />
            <main className="flex-1 overflow-auto">{children}</main>
          </div>
        </div>
      </body>
    </html>
  )
}
