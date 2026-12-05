import { APPLE_THEMES, useTheme, type Theme } from '../lib/theme';
import { AnimIcon, Card, CardHead, Segmented } from './ui';

/**
 * مظهر لوحة التحكم: ستة ثيمات بأسلوب ميزان + فاتح/داكن/حسب الجهاز.
 * الاختيار بيتحفظ على الجهاز ده بس، ومنيو الزبائن مش بيتأثر بيه.
 */
export default function DashboardThemeCard({ lang }: { lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const theme = useTheme((s) => s.theme);
  const appleTheme = useTheme((s) => s.appleTheme);
  const setTheme = useTheme((s) => s.setTheme);
  const setAppleTheme = useTheme((s) => s.setAppleTheme);

  return (
    <Card data-card>
      <CardHead
        icon="palette"
        title={ar ? 'شكل لوحة التحكم' : 'Dashboard look'}
        desc={ar ? 'بيتحفظ على الجهاز ده بس. منيو الزبائن ليه لونه الخاص تحت.' : 'Saved on this device only. The customer menu has its own color below.'}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[15px] font-semibold text-label">{ar ? 'الوضع' : 'Mode'}</span>
        <Segmented<Theme>
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: <AnimIcon name="sun" size={14} />, title: ar ? 'فاتح' : 'Light' },
            { value: 'dark', label: <AnimIcon name="moon" size={14} />, title: ar ? 'داكن' : 'Dark' },
            { value: 'system', label: <AnimIcon name="monitor" size={14} />, title: ar ? 'زي الجهاز' : 'System' },
          ]}
        />
      </div>

      <div role="radiogroup" aria-label={ar ? 'ثيم اللوحة' : 'Dashboard theme'} className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {APPLE_THEMES.map((th) => {
          const on = th.id === appleTheme;
          return (
            <button
              key={th.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setAppleTheme(th.id)}
              className={`ease-apple flex items-center gap-3 rounded-[16px] p-3 text-start transition duration-200 active:scale-[0.98] ${
                on ? 'bg-[var(--accent-soft)] ring-2 ring-[var(--tint)]' : 'bg-[var(--surface-2)] hover:brightness-[0.98]'
              }`}
            >
              <span className="h-9 w-9 shrink-0 rounded-full shadow-sm ring-1 ring-black/5" style={{ background: th.swatch }} aria-hidden />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold text-label">{ar ? th.nameAr : th.nameEn}</span>
                <span className="block truncate text-[12px] text-label-3">{ar ? th.subAr : th.subEn}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
