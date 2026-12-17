'use strict';
// Playgama in-app catalog file (for the console upload) built from h5-iap.json.
// Output = array of { productId, type: "consumable"|"non_consumable", priceUsd, title, description }.
const fs = require('fs');
const path = require('path');

const TYPE = { consumable: 'consumable', permanent: 'non_consumable', non_consumable: 'non_consumable' };

/**
 * manifest = result of readIapManifest/readIapFile ({ file, products, errors }).
 * Returns { catalog, errors, warnings }. Errors: unreadable file, no products, missing/wrong type or priceUsd (catalog is then []).
 * Warnings: missing title/description (the console needs them; the product is still written without the field).
 */
function buildCatalog(manifest) {
  const file = manifest.file || 'h5-iap.json';
  const errors = [...manifest.errors];
  const warnings = [];
  if (errors.length) return { catalog: [], errors, warnings };
  if (!manifest.products.length) return { catalog: [], errors: [`${file} has no products.`], warnings };
  const catalog = [];
  for (const p of manifest.products) {
    const type = TYPE[p.type];
    if (!type) errors.push(`${file}: product '${p.id}' needs "type": "consumable" or "non_consumable"${p.type === undefined ? '' : ` (got '${p.type}')`}.`);
    if (typeof p.priceUsd !== 'number' || !isFinite(p.priceUsd) || p.priceUsd <= 0) errors.push(`${file}: product '${p.id}' needs "priceUsd" as a number above 0, e.g. 0.99${p.priceUsd === undefined ? '' : ` (got ${JSON.stringify(p.priceUsd)})`}.`);
    const title = typeof p.title === 'string' ? p.title.trim() : '';
    const description = typeof p.description === 'string' ? p.description.trim() : '';
    const missing = [!title && 'title', !description && 'description'].filter(Boolean);
    if (missing.length) warnings.push(`${file}: product '${p.id}' has no ${missing.join(' and ')}; the Playgama console needs ${missing.length > 1 ? 'both' : 'it'}, fill ${missing.length > 1 ? 'them' : 'it'} in the catalog file or add ${missing.length > 1 ? 'them' : 'it'} to h5-iap.json.`);
    const item = { productId: p.id, type, priceUsd: p.priceUsd };
    if (title) item.title = title;
    if (description) item.description = description;
    catalog.push(item);
  }
  return errors.length ? { catalog: [], errors, warnings } : { catalog, errors, warnings };
}

/** Where h5-iap.json lives for a build folder or a Unity project folder; a file path is used as is. Null when none. */
function findIapFile(input) {
  const abs = path.resolve(input);
  if (!fs.existsSync(abs)) return null;
  if (fs.statSync(abs).isFile()) return abs;
  for (const f of ['h5-iap.json', 'StreamingAssets/h5-iap.json', 'Assets/StreamingAssets/h5-iap.json']) {
    if (fs.existsSync(path.join(abs, f))) return path.join(abs, f);
  }
  return null;
}

module.exports = { buildCatalog, findIapFile };
