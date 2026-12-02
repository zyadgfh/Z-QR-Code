import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { useTheme } from './lib/theme';
import './index.css';

// Toaster كسول: يسحب ui.tsx ومكتبة الحركة خارج حزمة الإقلاع الأولية (ميزانية الحزمة)
const Toaster = React.lazy(() =>
  import('./components/ui').then((m) => ({ default: m.Toaster }))
);



// تهيئة المظهر (فاتح/داكن/نظام) قبل الرسم الأول — بلا وميض
useTheme.getState().init();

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
