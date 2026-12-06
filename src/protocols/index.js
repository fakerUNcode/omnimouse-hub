/**
 * Protocol Adapter Registry & Auto-Detection
 */

import { detectBrandsByVendorId, getBrandById } from '../core/vendor-registry.js';
import { CompXProtocolAdapter } from './compx-adapter.js';
import { GenericHidProtocolAdapter } from './generic-hid-adapter.js';
import { KeychronViaProtocolAdapter } from './keychron-via-adapter.js';
import { LogitechHidppAdapter } from './logitech-hidpp-adapter.js';
import { MchoseRealtekProtocolAdapter } from './mchose-realtek-adapter.js';
import { RapooProtocolAdapter } from './rapoo-adapter.js';
import { RazerProtocolAdapter } from './razer-protocol-adapter.js';

export const PROTOCOL_ADAPTERS = Object.freeze({
  rapoo: new RapooProtocolAdapter(),
  compx: new CompXProtocolAdapter(),
  mchose_realtek: new MchoseRealtekProtocolAdapter(),
  logitech_hidpp: new LogitechHidppAdapter(),
  razer_hid: new RazerProtocolAdapter(),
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

export function autoDetectBrandForHidDevice(device) {
  if (!device) return null;
  const name = String(device.productName || '').toLowerCase();
  const nameHints = [
    ['logitech', 'logitech'],
    ['lightspeed', 'logitech'],
    ['g pro', 'logitech'],
    ['g502', 'logitech'],
    ['g304', 'logitech'],
    ['razer', 'razer'],
    ['viper', 'razer'],
    ['deathadder', 'razer'],
    ['basilisk', 'razer'],
    ['bloody', 'bloody'],
    ['a4tech', 'bloody'],
    ['steelseries', 'steelseries'],
    ['aerox', 'steelseries'],
    ['rival', 'steelseries'],
    ['corsair', 'corsair'],
    ['rog ', 'asus_rog'],
    ['asus', 'asus_rog'],
    ['lamzu', 'lamzu'],
    ['ajazz', 'ajazz'],
    ['mchose', 'mchose'],
    ['rapoo', 'rapoo'],
    ['atk', 'atk'],
    ['vxe', 'vgn'],
    ['vgn', 'vgn'],
    ['scyrox', 'scyrox'],
    ['oyrein', 'oyrein'],
    ['darmoshark', 'darmoshark'],
    ['keychron', 'keychron'],
    ['aula', 'aula'],
    ['dareu', 'dareu'],
    ['eweadn', 'eweadn'],
    ['jamesdonkey', 'jamesdonkey'],
  ];
  for (const [needle, brandId] of nameHints) {
    if (name.includes(needle)) return getBrandById(brandId);
  }
  const matchedBrands = detectBrandsByVendorId(device.vendorId);
  return matchedBrands.length > 0 ? matchedBrands[0] : null;
}

export function autoSelectAdapterForHidDevice(device) {
  if (!device) return PROTOCOL_ADAPTERS.rapoo;
  const vid = device.vendorId;
  const usagePages = new Set((device.collections || []).map((c) => c.usagePage));

  // Prefer explicit brand match (by productName or VID) first
  const detectedBrand = autoDetectBrandForHidDevice(device);
  if (detectedBrand) {
    if (usagePages.has(0xff0b)) return PROTOCOL_ADAPTERS.mchose_realtek;
    if (usagePages.has(0xff02) && detectedBrand.id !== 'rapoo') return PROTOCOL_ADAPTERS.compx;
    if (usagePages.has(0xffc1) || usagePages.has(0xff60)) return PROTOCOL_ADAPTERS.keychron_via;
    return getProtocolAdapter(detectedBrand.protocolId);
  }

  // Fallback to Usage Page signature even when VID is new/unlisted
  if (usagePages.has(0xff0b)) return PROTOCOL_ADAPTERS.mchose_realtek;
  if (usagePages.has(0xff02)) return PROTOCOL_ADAPTERS.compx;
  if (usagePages.has(0xffc1) || usagePages.has(0xff60)) return PROTOCOL_ADAPTERS.keychron_via;
  if (usagePages.has(0xff01) && vid !== 0x24ae) return PROTOCOL_ADAPTERS.mchose_realtek;
  return PROTOCOL_ADAPTERS.generic_hid;
}
