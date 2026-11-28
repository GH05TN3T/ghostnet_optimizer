import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { inTauri } from "./api";

export interface DriversState {
  status: "idle" | "searching" | "working" | "done" | "error";
  found: number;
  index: number;
  current: string;
  phase: "download" | "install" | "";
  installed: number;
  reboot: boolean;
  error?: string;
  /** Líneas de resultado por driver (para la lista). */
  log: { title: string; ok: boolean }[];
}

type Ev =
  | { kind: "searching" }
  | { kind: "found"; count: number }
  | { kind: "item"; title: string; index: number; total: number }
  | { kind: "phase"; phase: "download" | "install" }
  | { kind: "installed"; title: string; ok: boolean }
  | { kind: "done"; installed: number; reboot: boolean }
  | { kind: "error"; text: string }
  | { kind: "end" };

const initial: DriversState = { status: "idle", found: 0, index: 0, current: "", phase: "", installed: 0, reboot: false, log: [] };
let state: DriversState = initial;
const subs = new Set<() => void>();
const set = (s: Partial<DriversState>) => {
  state = { ...state, ...s };
  subs.forEach((f) => f());
};

if (inTauri) {
  listen<Ev>("drivers", ({ payload: e }) => {
    if (e.kind === "searching") set({ status: "searching", current: "" });
    else if (e.kind === "found") set({ found: e.count, status: e.count === 0 ? state.status : "working" });
    else if (e.kind === "item") set({ status: "working", index: e.index, found: e.total, current: e.title, phase: "" });
    else if (e.kind === "phase") set({ phase: e.phase });
    else if (e.kind === "installed") set({ log: [...state.log, { title: e.title, ok: e.ok }].slice(-60) });
    else if (e.kind === "done") set({ status: "done", installed: e.installed, reboot: e.reboot, current: "", phase: "" });
    else if (e.kind === "error") set({ status: "error", error: e.text });
    // "end" no cambia el estado: lo fija "done" o "error".
  }).catch(() => {});
}

export const driversStore = {
  get: () => state,
  begin: () => set({ ...initial, status: "searching" }),
  reset: () => set(initial),
  subscribe: (f: () => void) => {
    subs.add(f);
    return () => subs.delete(f);
  },
};

export function useDrivers() {
  return useSyncExternalStore(driversStore.subscribe, driversStore.get);
}

// ---------- Drivers originales por COMPONENTE (cualquier PC, de marca o clon) ----------

/**
 * Fabricantes de componentes por su ID de proveedor PCI/USB (VEN/VID).
 * Es el identificador universal del hardware: sirva la PC de la marca que sea,
 * un chip Intel es Intel y un Realtek es Realtek.
 */
const PCI_VENDORS: Record<string, { name: string; url?: string }> = {
  "8086": { name: "Intel", url: "https://www.intel.com/content/www/us/en/download-center/home.html" },
  "8087": { name: "Intel", url: "https://www.intel.com/content/www/us/en/download-center/home.html" },
  "10de": { name: "NVIDIA", url: "https://www.nvidia.com/Download/index.aspx" },
  "1002": { name: "AMD / ATI", url: "https://www.amd.com/en/support" },
  "1022": { name: "AMD", url: "https://www.amd.com/en/support" },
  "10ec": { name: "Realtek", url: "https://www.realtek.com/en/downloads" },
  "14e4": { name: "Broadcom", url: "https://www.broadcom.com/support/download-search" },
  "168c": { name: "Qualcomm Atheros" },
  "17cb": { name: "Qualcomm" },
  "1969": { name: "Qualcomm Atheros (Killer)", url: "https://www.killernetworking.com/driver-downloads/" },
  "14c3": { name: "MediaTek", url: "https://www.mediatek.com/products/connectivity-and-networking" },
  "1814": { name: "MediaTek / Ralink" },
  "11ab": { name: "Marvell", url: "https://www.marvell.com/support.html" },
  "1b4b": { name: "Marvell", url: "https://www.marvell.com/support.html" },
  "1d6a": { name: "Marvell / Aquantia" },
  "1b21": { name: "ASMedia", url: "https://www.asmedia.com.tw/eng/e_show_products.php" },
  "1106": { name: "VIA" },
  "197b": { name: "JMicron" },
  "144d": { name: "Samsung", url: "https://semiconductor.samsung.com/consumer-storage/support/tools/" },
  "15b7": { name: "SanDisk / WD", url: "https://support.wd.com/" },
  "1c5c": { name: "SK hynix" },
  "1344": { name: "Micron / Crucial", url: "https://www.crucial.com/support" },
  "126f": { name: "Silicon Motion" },
  "104c": { name: "Texas Instruments" },
  "1217": { name: "O2Micro" },
  "1524": { name: "ENE" },
  "1b73": { name: "Fresco Logic" },
  "1912": { name: "Renesas" },
};

const USB_VENDORS: Record<string, { name: string; url?: string }> = {
  "0bda": { name: "Realtek", url: "https://www.realtek.com/en/downloads" },
  "8087": { name: "Intel", url: "https://www.intel.com/content/www/us/en/download-center/home.html" },
  "13d3": { name: "IMC / Azurewave" },
  "0b05": { name: "ASUS", url: "https://www.asus.com/support/download-center/" },
  "0cf3": { name: "Qualcomm Atheros" },
  "148f": { name: "MediaTek / Ralink" },
  "0e8d": { name: "MediaTek", url: "https://www.mediatek.com/" },
};

export interface Component {
  bus: "PCI" | "USB" | "other";
  ven: string | null;
  dev: string | null;
  hwid: string | null;
  /** Nombre del fabricante del componente (Intel, Realtek, NVIDIA…) si se reconoce. */
  maker: string | null;
  /** Página oficial del fabricante del componente, si existe. */
  makerUrl: string | null;
  /** Catálogo de Windows Update: driver original firmado, para cualquier marca. */
  catalogUrl: string | null;
}

/**
 * Identifica un componente a partir de su Id de instancia del Administrador de
 * dispositivos y devuelve de dónde bajar su driver original.
 */
export function resolveComponent(instanceId: string): Component {
  const id = (instanceId || "").toUpperCase();
  const pci = id.match(/VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})/);
  const usb = id.match(/VID_([0-9A-F]{4})&PID_([0-9A-F]{4})/);
  let bus: Component["bus"] = "other";
  let ven: string | null = null;
  let dev: string | null = null;
  let hwid: string | null = null;
  let query: string | null = null;
  let entry: { name: string; url?: string } | undefined;

  if (pci) {
    bus = "PCI";
    ven = pci[1];
    dev = pci[2];
    hwid = `PCI\\VEN_${ven}&DEV_${dev}`;
    query = `VEN_${ven}&DEV_${dev}`;
    entry = PCI_VENDORS[ven.toLowerCase()];
  } else if (usb) {
    bus = "USB";
    ven = usb[1];
    dev = usb[2];
    hwid = `USB\\VID_${ven}&PID_${dev}`;
    query = `VID_${ven}&PID_${dev}`;
    entry = USB_VENDORS[ven.toLowerCase()];
  }

  return {
    bus,
    ven,
    dev,
    hwid,
    maker: entry?.name ?? null,
    makerUrl: entry?.url ?? null,
    // El catálogo de Microsoft tiene los drivers originales de casi cualquier hardware.
    catalogUrl: query ? `https://www.catalog.update.microsoft.com/Search.aspx?q=${encodeURIComponent(query)}` : null,
  };
}

/** Enlace a la página de drivers del fabricante, según el modelo detectado. */
export function vendorLink(manufacturer: string, model: string): { name: string; url: string } | null {
  const m = manufacturer.toLowerCase();
  const q = encodeURIComponent(`${manufacturer} ${model}`.trim());
  if (m.includes("micro-star") || m.includes("msi")) return { name: "MSI", url: "https://www.msi.com/support/download" };
  if (m.includes("dell")) return { name: "Dell", url: "https://www.dell.com/support/home/drivers" };
  if (m.includes("hp") || m.includes("hewlett")) return { name: "HP", url: "https://support.hp.com/us-en/drivers" };
  if (m.includes("lenovo")) return { name: "Lenovo", url: "https://pcsupport.lenovo.com/" };
  if (m.includes("asus")) return { name: "ASUS", url: "https://www.asus.com/support/download-center/" };
  if (m.includes("acer")) return { name: "Acer", url: "https://www.acer.com/us-en/support/drivers-and-manuals" };
  if (m.includes("gigabyte")) return { name: "Gigabyte", url: "https://www.gigabyte.com/Support" };
  if (m.includes("razer")) return { name: "Razer", url: "https://mysupport.razer.com/app/warranty" };
  if (m.includes("samsung")) return { name: "Samsung", url: "https://www.samsung.com/us/support/downloads/" };
  if (m.includes("microsoft")) return { name: "Microsoft", url: "https://support.microsoft.com/surface/download-drivers-and-firmware-for-surface" };
  if (m.includes("toshiba") || m.includes("dynabook")) return { name: "Dynabook", url: "https://support.dynabook.com/drivers" };
  if (m.includes("huawei")) return { name: "Huawei", url: "https://consumer.huawei.com/en/support/" };
  // Sin fabricante conocido: buscador general.
  return { name: "Buscar en Google", url: `https://www.google.com/search?q=${q}+drivers` };
}
