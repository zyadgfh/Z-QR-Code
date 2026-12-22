// أقرب وسيلة يوصل بيها الزبون للكافيه من «اسأل المنيو»: محادثة الترابيزة لو قاعد جوه،
// وبعدها التليفون، وبعده أي قناة مراسلة منشورة. null لو الكافيه مش منزّل أي وسيلة.
const SOCIAL_ORDER = ['whatsapp', 'instagram', 'facebook', 'website'];

export function cafeContact({ tableChat = false, phone = null, social = null } = {}) {
  if (tableChat) return { kind: 'chat' };
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  if (digits) return { kind: 'link', href: `tel:${digits}` };
  const key = SOCIAL_ORDER.find((k) => social && /^https?:\/\//i.test(social[k] || ''));
  return key ? { kind: 'link', href: social[key] } : null;
}
