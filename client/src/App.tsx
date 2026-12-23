import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { api } from './lib/api';
// الشاشات الثقيلة تُحمَّل كسولًا (D8 + ميزانية الحزمة) — Landing والمنيو وصفحات الزبون
// ولوحات الأدمن كلها chunks مستقلة؛ الإقلاع الأولي يظل خفيفًا.
const Landing = lazy(() => import('./pages/Landing'));
const CustomerMenu = lazy(() => import('./pages/customer/CustomerMenu'));
const CartPage = lazy(() => import('./pages/customer/CartPage'));
const OrderStatus = lazy(() => import('./pages/customer/OrderStatus'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const DashLogin = lazy(() => import('./pages/dash/DashLogin'));
const DashLayout = lazy(() => import('./pages/dash/DashLayout'));
const DashHome = lazy(() => import('./pages/dash/DashHome'));
const DashOnboarding = lazy(() => import('./pages/dash/DashOnboarding'));
const DashOrders = lazy(() => import('./pages/dash/DashOrders'));
const DashSessions = lazy(() => import('./pages/dash/DashSessions'));
const DashFloor = lazy(() => import('./pages/dash/DashFloor'));
const DashDiscounts = lazy(() => import('./pages/dash/DashDiscounts'));
const DashMenu = lazy(() => import('./pages/dash/DashMenu'));
const DashTables = lazy(() => import('./pages/dash/DashTables'));
const DashSettings = lazy(() => import('./pages/dash/DashSettings'));
const DashSubscription = lazy(() => import('./pages/dash/DashSubscription'));
const CustomerDisplay = lazy(() => import('./pages/dash/CustomerDisplay'));
const DashStaff = lazy(() => import('./pages/dash/DashStaff'));
const DashAnalytics = lazy(() => import('./pages/dash/DashAnalytics'));
const DashFinance = lazy(() => import('./pages/dash/DashFinance'));
const DashShifts = lazy(() => import('./pages/dash/DashShifts'));
const DashAttendance = lazy(() => import('./pages/dash/DashAttendance'));
const DashReports = lazy(() => import('./pages/dash/DashReports'));
const DashVisits = lazy(() => import('./pages/dash/DashVisits'));
const DashPOS = lazy(() => import('./pages/dash/DashPOS'));
const DashReservations = lazy(() => import('./pages/dash/DashReservations'));
const DashRatings = lazy(() => import('./pages/dash/DashRatings'));
const DashInventory = lazy(() => import('./pages/dash/DashInventory'));
const DashSuppliers = lazy(() => import('./pages/dash/DashSuppliers'));
const DashPurchaseOrders = lazy(() => import('./pages/dash/DashPurchaseOrders'));
const KitchenDisplay = lazy(() => import('./pages/dash/KitchenDisplay'));
const AdminPanel = lazy(() => import('./pages/admin/AdminPanel'));
import { useAuth } from './stores/auth';

export default function App() {
  // الدومين المخصص (MKT-02): الزبون يمسح QR على cafe.example.com فيصل للجذر —
  // نحسم المحل من Host عبر /api/public/resolve ونوجه لمنيوه فورًا. الجذر عادي → تسجيل الدخول كما هو.
  useEffect(() => {
    if (window.location.pathname !== '/') return;
    api<{ slug: string }>('/api/public/resolve')
      .then((r) => {
        if (r?.slug) window.location.replace(`/${r.slug}`);
      })
      .catch(() => {});
  }, []);

  // منع قائمة الزر الأيمن للموقع كله، مع استثناء مالك المنصة فقط.
  // هذا إجراء واجهة وليس حدًا أمنيًا؛ المحتوى المحمي يظل معتمدًا على الخادم.
  useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      if (useAuth.getState().me?.user.role !== 'platform_admin') event.preventDefault();
    };
    window.addEventListener('contextmenu', handleContextMenu);
    return () => window.removeEventListener('contextmenu', handleContextMenu);
  }, []);

  return (
    <Suspense
      fallback={
        <div className="grid min-h-dvh place-items-center bg-[#f5f5f7]">
          <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-stone-200 border-t-teal-700" />
        </div>
      }
    >
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/dash/login" element={<DashLogin />} />
      <Route path="/dash/kds" element={<KitchenDisplay />} />
      <Route path="/dash/display" element={<CustomerDisplay />} />
      <Route path="/dash" element={<DashLayout />}>
        <Route index element={<DashHome />} />
        <Route path="onboarding" element={<DashOnboarding />} />
        <Route path="orders" element={<DashOrders />} />
        <Route path="sessions" element={<DashSessions />} />
        <Route path="floor" element={<DashFloor />} />
        <Route path="finance" element={<DashFinance />} />
        <Route path="shifts" element={<DashShifts />} />
        <Route path="attendance" element={<DashAttendance />} />
        <Route path="reports" element={<DashReports />} />
        <Route path="visits" element={<DashVisits />} />
        <Route path="pos" element={<DashPOS />} />
        <Route path="reservations" element={<DashReservations />} />
        <Route path="ratings" element={<DashRatings />} />
        <Route path="inventory" element={<DashInventory />} />
        <Route path="suppliers" element={<DashSuppliers />} />
        <Route path="purchase-orders" element={<DashPurchaseOrders />} />
        <Route path="menu" element={<DashMenu />} />
        <Route path="tables" element={<DashTables />} />
        <Route path="settings" element={<DashSettings />} />
        <Route path="subscription" element={<DashSubscription />} />
        <Route path="staff" element={<DashStaff />} />
        <Route path="analytics" element={<DashAnalytics />} />
        <Route path="discounts" element={<DashDiscounts />} />
      </Route>
      <Route path="/admin" element={<AdminPanel />} />
      {/* صفحات قانونية عامة (D6) */}
      <Route path="/privacy" element={<LegalPage />} />
      <Route path="/terms" element={<LegalPage />} />
      {/* العميل: /{shop-slug}/t/{table} حسب المواصفات */}
      <Route path="/:slug" element={<CustomerMenu />} />
      <Route path="/:slug/t/:table" element={<CustomerMenu />} />
      <Route path="/:slug/cart" element={<CartPage />} />
      <Route path="/:slug/o/:orderId" element={<OrderStatus />} />
      <Route path="*" element={<Navigate to="/dash" replace />} />
    </Routes>
    </Suspense>
  );
}
