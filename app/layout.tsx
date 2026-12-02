import type { Metadata } from 'next';
import {
  Inter,
  Poppins,
  Hind_Siliguri,
  JetBrains_Mono,
} from 'next/font/google';
import './globals.css';

const interDisplay = Inter({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-inter',
  display: 'swap',
});

const poppinsSans = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-poppins',
  display: 'swap',
});

const hindSiliguri = Hind_Siliguri({
  subsets: ['bengali'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-bn',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

const appUrl = process.env.APP_URL || 'https://regardsagro-erp.bd';

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: 'RegardsAgro Enterprise — Private ERP Console & Portal',
    template: '%s | RegardsAgro Enterprise ERP',
  },
  description:
    'Confidential and secure internal multi-business agro ERP platform for RegardsAgro. Authorized personnel only.',
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      'max-video-preview': -1,
      'max-image-preview': 'none',
      'max-snippet': -1,
    },
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${interDisplay.variable} ${poppinsSans.variable} ${hindSiliguri.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <meta name="robots" content="noindex, nofollow, noarchive, nosnippet" />
        <meta name="googlebot" content="noindex, nofollow" />
      </head>
      <body
        className="bg-[#F8FAFC] text-slate-900 dark:bg-[#090D16] dark:text-slate-100 antialiased selection:bg-emerald-700 selection:text-white"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
