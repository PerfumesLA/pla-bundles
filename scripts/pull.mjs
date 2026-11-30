// Copies the live bundle config (saved from the admin UI) back into config/bundles.json, so the file stays the backup.
// Read-only on the store. Usage (from apps/pla-bundles): node scripts/pull.mjs   then review `git diff config/bundles.json`.
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';

const DISCOUNT = process.env.PLA_BUNDLES_DISCOUNT || 'gid://shopify/DiscountAutomaticNode/1378763046947';
const file = new URL('../config/bundles.json', import.meta.url);
const out = execFileSync(process.env.SHOPIFY_CLI || `${homedir()}/.local/bin/shopify`,
  ['app', 'execute', '--store', 'perfumes-los-angeles.myshopify.com', '--query-file', 'scripts/config-get.graphql', '--variables', JSON.stringify({ id: DISCOUNT })],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const node = JSON.parse(out.slice(out.indexOf('{'))).discountNode;
if (!node?.metafield) throw new Error(`no bundle config on ${DISCOUNT}`);
const live = JSON.parse(node.metafield.value);
const old = JSON.parse(readFileSync(file, 'utf8'));
// Keep the file's comment and the collection handle labels (not stored live).
const label = Object.fromEntries(old.bundles.filter((b) => b.collection).map((b) => [b.collectionId, b.collection]));
live.bundles = live.bundles.map((b) => (label[b.collectionId] ? { ...b, collection: label[b.collectionId] } : b));
writeFileSync(file, JSON.stringify({ _comment: old._comment, ...live }, null, 2) + '\n');
console.log(`config/bundles.json <- ${node.id} (saved ${node.metafield.updatedAt}), ${live.bundles.length} bundles`);
