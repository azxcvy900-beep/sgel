import './globals.css';

export const metadata = {
  title: 'راصد واتساب الذكي | متابعة الطلبات والفروع عبر Gemini',
  description: 'اربط واتساب ويب مع الذكاء الاصطناعي Gemini لقراءة الرسائل واستخراج الطلبات وتنبيهات الفروع لحظياً',
  manifest: '/manifest.json',
};

export const viewport = {
  themeColor: '#059669',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-slate-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
