import { useEffect } from 'react';
import { Link } from 'react-router-dom';

/** صفحة هبوط لأصحاب الكافيهات والمحلات — الرقم والأسعار من متغيرات VITE_ (انظر README) */
const SALES_WA = ((import.meta.env.VITE_SALES_WHATSAPP as string | undefined) || '').replace(/\D/g, '');
const PRICE = (import.meta.env.VITE_MONTHLY_PRICE as string | undefined) || '150';
const DEMO = (import.meta.env.VITE_DEMO_SLUG as string | undefined) || 'nile-cafe';
const BRAND = (import.meta.env.VITE_BRAND as string | undefined) || 'QR Menu';

const features = [
  ['💬', 'طلب من الترابيزة وواتساب', 'الزبون يمسح الكود، يختار، ويبعت الطلب. نسخة كمان تروح على واتساب المحل.'],
  ['🚫', 'من غير عمولة', 'اشتراك شهري ثابت. مفيش نسبة على أي طلب ولا وسيط بينك وبين زبونك.'],
  ['📱', 'لوحة تحكم على موبايلك', 'استقبل الطلبات بصوت تنبيه، اقبل بوقت متوقع، وعدّل الأسعار من أي مكان.'],
  ['🖨️', 'كود QR جاهز للطباعة', 'كود لكل ترابيزة بملف طباعة، وتعديل المنيو يظهر فورًا من غير ما تطبع تاني.'],
  ['🌐', 'عربي بالكامل', 'واجهة RTL وأسعار بالجنيه، وإنجليزي للسياح لو عايز.'],
  ['⭐', 'نقاط ولاء وكودات خصم', 'رجّع زباينك بنقاط وخصومات من غير ما تدفع لحد.'],
] as const;

export default function Landing() {
  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    document.title = BRAND + ' | منيو QR لكافيهك';
  }, []);
  const msg = encodeURIComponent('السلام عليكم، عايز أجرب منيو QR لمحلي (تجربة مجانية)');
  const cta = SALES_WA ? `https://wa.me/${SALES_WA}?text=${msg}` : '#';
  return (
    <div dir="rtl" className="min-h-dvh bg-[#f5f5f7] text-stone-900">
      <header className="mx-auto max-w-4xl px-5 pb-10 pt-14 text-center">
        <p className="mb-3 text-sm font-black text-teal-700">{BRAND}</p>
        <h1 className="text-3xl font-black leading-tight sm:text-5xl">منيو QR لكافيهك. طلبات على واتساب. من غير عمولة.</h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-stone-600">
          نجهزلك المنيو ونطبعلك كود الترابيزات. تبدأ في يوم واحد، وبتدفع {PRICE} جنيه في الشهر بس.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <a href={cta} target="_blank" rel="noopener noreferrer" className="rounded-full bg-[#25D366] px-6 py-3 font-black text-white shadow-lg">
            ابدأ تجربة مجانية على واتساب
          </a>
          <Link to={`/${DEMO}/t/3`} className="rounded-full bg-white px-6 py-3 font-black text-stone-800 shadow">
            جرّب منيو ديمو
          </Link>
        </div>
        {!SALES_WA && <p className="mt-3 text-xs text-red-600">تنبيه للمالك: اضبط VITE_SALES_WHATSAPP عشان زر واتساب يشتغل.</p>}
      </header>

      <section className="mx-auto grid max-w-4xl gap-4 px-5 sm:grid-cols-2 lg:grid-cols-3">
        {features.map(([i, t, d]) => (
          <div key={t} className="rounded-[22px] bg-white p-5 shadow-sm">
            <p className="text-3xl">{i}</p>
            <h3 className="mt-2 font-black">{t}</h3>
            <p className="mt-1 text-sm text-stone-600">{d}</p>
          </div>
        ))}
      </section>

      <section className="mx-auto mt-10 max-w-4xl px-5">
        <div className="rounded-[26px] bg-white p-6 text-center shadow-sm">
          <h2 className="text-2xl font-black">سعر واحد واضح</h2>
          <p className="mt-2 text-5xl font-black text-teal-700">{PRICE} <span className="text-lg">ج.م / شهر</span></p>
          <p className="mt-2 text-stone-600">13 يوم تجربة مجانية. بعدها الدفع فودافون كاش أو إنستا باي، وتتفعل في نفس اليوم.</p>
        </div>
      </section>

      <section className="mx-auto mt-10 max-w-4xl px-5 pb-16">
        <h2 className="mb-3 text-xl font-black">أسئلة سريعة</h2>
        {[
          ['محتاج أجهزة أو برنامج؟', 'لا. اللوحة بتفتح من أي موبايل أو تابلت.'],
          ['مين بيجهز المنيو؟', 'ممكن ترفع صورة المنيو بتاعك ويتحول لأصناف، أو نجهزه معاك.'],
          ['فيه عمولة على الطلبات؟', 'لا. الاشتراك الشهري هو الوحيد.'],
          ['لو وقفت الاشتراك؟', 'المنيو بيتقفل بس، وبياناتك تفضل محفوظة لو رجعت.'],
        ].map(([q, a]) => (
          <details key={q} className="mb-2 rounded-2xl bg-white p-4 shadow-sm">
            <summary className="cursor-pointer font-bold">{q}</summary>
            <p className="mt-2 text-sm text-stone-600">{a}</p>
          </details>
        ))}
        <p className="mt-8 text-center text-xs text-stone-500">
          <Link to="/terms">الشروط</Link> · <Link to="/privacy">الخصوصية</Link> · <Link to="/dash">دخول أصحاب المحلات</Link>
        </p>
      </section>
    </div>
  );
}
