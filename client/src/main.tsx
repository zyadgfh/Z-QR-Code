import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { useTheme } from './lib/theme';
// خط ميزان (IBM Plex Sans Arabic) مستضاف محليًا: بدون طلبات لجوجل ويشتغل أوفلاين
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import './index.css';

// Toaster كسول: يسحب ui.tsx ومكتبة الحركة خارج حزمة الإقلاع الأولية (ميزانية الحزمة)
const Toaster = React.lazy(() =>
  import('./components/ui').then((m) => ({ default: m.Toaster }))
);

// تهيئة المظهر (فاتح/داكن/نظام) قبل الرسم الأول — بلا وميض
useTheme.getState().init();

// مراسل الأخطاء (P1): ملف صغير يُحمَّل بعد الرسم فلا يمسّ حزمة الإقلاع.
// في التطوير لا نرسل شيئًا — الضجيج المحلي لا قيمة له وSentry للإنتاج.
if (import.meta.env.PROD) {
  void import('./lib/errorReporter')
    .then((m) => m.installErrorReporter())
    .catch(() => undefined);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <React.Suspense fallback={null}>
        <App />
        <Toaster />
      </React.Suspense>
    </BrowserRouter>
  </React.StrictMode>
);
