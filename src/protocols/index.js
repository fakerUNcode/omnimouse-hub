/**
 * Protocol Adapter Registry & Auto-Detection
 */

import { detectBrandsByVendorId, getBrandById } from '../core/vendor-registry.js';
import { CompXProtocolAdapter } from './compx-adapter.js';
import { GenericHidProtocolAdapter } from './generic-hid-adapter.js';
import { KeychronViaProtocolAdapter } from './keychron-via-adapter.js';
import { MchoseRealtekProtocolAdapter } from './mchose-realtek-adapter.js';
import { RapooProtocolAdapter } from './rapoo-adapter.js';

export const PROTOCOL_ADAPTERS = Object.freeze({
  rapoo: new RapooProtocolAdapter(),
  compx: new CompXProtocolAdapter(),
  mchose_realtek: new MchoseRealtekProtocolAdapter(),
  keychron_via: new KeychronViaProtocolAdapter(),
  generic_hid: new GenericHidProtocolAdapter(),
});

export function listProtocolAdapters() {
  return Object.values(PROTOCOL_ADAPTERS);
}

export function getProtocolAdapter(id) {
  return PROTOCOL_ADAPTERS[id] || PROTOCOL_ADAPTERS.rapoo;
}

export function getAdapterForBrand(brandId) {
  const brand = getBrandById(brandId);
  return getProtocolAdapter(brand.protocolId);
}

export function autoSelectAdapterForHidDevice(device) {
  if (!device) return PROTOCOL_ADAPTERS.rapoo;
  const vid = device.vendorId;
  const matchedBrands = detectBrandsByVendorId(vid);
  if (matchedBrands.length > 0) {
    // Check usage page hints for multi-protocol vendors (e.g. MCHOSE vs CompX)
    const usagePages = new Set((device.collections || []).map((c) => c.usagePage));
    if (usagePages.has(0xff02)) return PROTOCOL_ADAPTERS.compx;
    if (usagePages.has(0xffc1) || usagePages.has(0xff60)) return PROTOCOL_ADAPTERS.keychron_via;
    if (usagePages.has(0xff01) || usagePages.has(0xff0b)) {
      if (vid === 0x24ae) return PROTOCOL_ADAPTERS.rapoo;
      return PROTOCOL_ADAPTERS.mchose_realtek;
    }
    return getProtocolAdapter(matchedBrands[0].protocolId);
  }
  return PROTOCOL_ADAPTERS.generic_hid;
}
