export const RADIUS_MIN_M: number;
export const RADIUS_MAX_M: number;
export const RADIUS_DEFAULT_M: number;

export type PublicProximity = {
  radius_m: number;
  lat: number;
  lng: number;
  title: string | null;
  message: string | null;
  code: string | null;
};

export type ProximityCoords = { lat: number; lng: number };

export type ProximityResult =
  | { state: 'off' }
  | { state: 'near' | 'far'; distance_m: number; radius_m: number };

export function isValidCoord(lat: number, lng: number): boolean;
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number;
export function proximityState(
  proximity: (Partial<PublicProximity> & { enabled?: boolean }) | null | undefined,
  coords: ProximityCoords | null | undefined
): ProximityResult;
export function formatDistance(lang: 'ar' | 'en', meters: number): string;
