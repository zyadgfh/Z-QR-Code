export type PrinterMode = 'browser' | 'usb' | 'bridge';
export type PrinterFormat = 'raster' | 'text';
export type PrinterConfig = { mode: PrinterMode; bridgeUrl: string; auto: boolean; width: number; format: PrinterFormat; widthDots: number };
export type TicketOption = { option_name?: string };
export type TicketItem = {
  name?: string;
  name_en?: string | null;
  qty?: number;
  options?: TicketOption[];
  note?: string | null;
  /** محطة التحضير اللي السطر بيتحضر فيها */
  station?: string | null;
  /** حالة السطر: pending | preparing | ready | served | voided */
  status?: string;
};
export type TicketOrder = {
  id?: string;
  table_number?: number | null;
  service?: string | null;
  created_at?: number;
  items?: TicketItem[];
  note?: string | null;
  total?: number | null;
};
export type TicketOpts = {
  shopName?: string;
  currency?: string;
  width?: number;
  cut?: boolean;
  beep?: boolean;
  /** تذكرة محطة واحدة: بترجع أسطرها بس وبتحمل اسمها وحالة كل سطر */
  station?: string;
  stationName?: string;
  /** المحطة اللي بتروح لها الأسطر اللي مالها محطة (المطبخ افتراضيًا) */
  defaultStation?: string;
};
export type PrintResult = { ok: boolean; mode: string; error?: string };

export const PRINTER_KEY: string;
export const STATION_DEFAULT: string;
export function itemsForStation(order: TicketOrder, station?: string | null, defaultStation?: string): TicketItem[];
export const DEFAULTS: PrinterConfig;
export function toPrinterAscii(input: unknown): string;
export function ticketLines(order: TicketOrder, opts?: TicketOpts): string[];
export function buildTicketBytes(order: TicketOrder, opts?: TicketOpts): Uint8Array;
export function loadPrinterConfig(): PrinterConfig;
export function savePrinterConfig(patch: Partial<PrinterConfig>): PrinterConfig;
export function usbSupported(): boolean;
export function connectUsbPrinter(): Promise<string>;
export function printViaUsb(bytes: Uint8Array): Promise<void>;
export function printViaBridge(url: string, bytes: Uint8Array): Promise<void>;
export function printTicket(order: TicketOrder, opts?: TicketOpts & { config?: PrinterConfig }): Promise<PrintResult>;

export type TicketBlock = { text?: string; qty?: number | string; bold?: boolean; center?: boolean; scale?: number; rule?: boolean };
export function ticketBlocks(order: TicketOrder, opts?: TicketOpts): TicketBlock[];
export function rasterBytesFromPixels(
  img: { width: number; height: number; data: ArrayLike<number> },
  opts?: { bandHeight?: number; threshold?: number; beep?: boolean; cut?: boolean }
): Uint8Array;
export function buildRasterTicket(order: TicketOrder, opts?: TicketOpts & { widthDots?: number; bandHeight?: number }): Promise<Uint8Array>;
