import { registerBundledLocales } from '@pascal-app/editor/locales'
import { Agentation } from 'agentation'
import { GeistPixelSquare } from 'geist/font/pixel'
import { Barlow, Noto_Sans_Arabic } from 'next/font/google'
import localFont from 'next/font/local'
import { headers } from 'next/headers'
import { registerDevLocales } from '@/lib/dev-locales'
import { PASCAL_LOCALE_HEADER, resolveUiLocale, uiDirection } from '@/lib/ui-locale'
import { ClientBootstrap } from './client-bootstrap'
import './globals.css'

registerBundledLocales()
registerDevLocales()

const geistSans = localFont({
  src: './fonts/GeistVF.woff',
  variable: '--font-geist-sans',
})
const geistMono = localFont({
  src: './fonts/GeistMonoVF.woff',
  variable: '--font-geist-mono',
})

const barlowLatin = Barlow({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-barlow',
  display: 'swap',
})

const notoArabic = Noto_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-arabic',
  display: 'swap',
})

// Same name as before, so the <html> className line stays untouched.
const barlow = { variable: `${barlowLatin.variable} ${notoArabic.variable}` }

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const enableDevDiagnostics =
    process.env.NODE_ENV === 'development' && process.env.PASCAL_DEV_DIAGNOSTICS === '1'
  const locale = resolveUiLocale((await headers()).get(PASCAL_LOCALE_HEADER))

  return (
    <html
      className={`${geistSans.variable} ${geistMono.variable} ${GeistPixelSquare.variable} ${barlow.variable}`}
      dir={uiDirection(locale)}
      lang={locale}
    >
      <body className="font-sans">
        <ClientBootstrap enableDevDiagnostics={enableDevDiagnostics} locale={locale}>
          {children}
        </ClientBootstrap>
        {enableDevDiagnostics && <Agentation />}
      </body>
    </html>
  )
}
