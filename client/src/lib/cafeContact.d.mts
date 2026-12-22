export type CafeContact = { kind: 'chat' } | { kind: 'link'; href: string };
export function cafeContact(opts?: {
  tableChat?: boolean;
  phone?: string | null;
  social?: Record<string, string> | null;
}): CafeContact | null;
