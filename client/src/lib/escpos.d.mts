export type PrinterMode = 'browser' | 'usb' | 'bridge';
export type PrinterConfig = { mode: PrinterMode; bridgeUrl: string; auto: boolean; width: number };
export type TicketOption = { option_name?: string };
export type TicketItem = { name?: string; name_en?: string | null; qty?: number; options?: TicketOption[]; note?: string | null };
export type TicketOrder = {
  id?: string;
  table_number?: number | null;
  service?: string | null;
  created_at?: number;
  items?: TicketItem[];
  note?: string | null;
  total?: number | null;
};
export type TicketOpts = { shopName?: string; currency?: string; width?: number; cut?: boolean; beep?: boolean };
export type PrintResult = { ok: boolean; mode: string; error?: string };

export const PRINTER_KEY: string;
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
