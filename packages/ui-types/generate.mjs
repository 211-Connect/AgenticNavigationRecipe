// Generate src/index.ts from schema.json (which scripts/export_ui_schema.py writes from the
// agent's Pydantic models).  node generate.mjs          write the file
//                            node generate.mjs --check  exit 1 when it is stale
import { readFile, writeFile } from 'node:fs/promises';
import { compile } from 'json-schema-to-typescript';

const here = new URL('.', import.meta.url);
const schema = JSON.parse(await readFile(new URL('schema.json', here), 'utf8'));
// Pydantic titles every field, which would make one type alias per field ("Label1",
// "Label2"...). Field titles go; model titles stay. A fixed-length tuple is `prefixItems`
// in Pydantic's schema and `items: []` for this generator.
function tidy(node, isProperty = false) {
  if (Array.isArray(node)) return node.forEach((item) => tidy(item));
  if (!node || typeof node !== 'object') return;
  if (isProperty) delete node.title;
  if (node.prefixItems) {
    node.items = node.prefixItems;
    delete node.prefixItems;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties') Object.values(value).forEach((p) => tidy(p, true));
    else tidy(value);
  }
}
tidy(schema);

const banner = [
  '/* eslint-disable */',
  '// GENERATED from the agent\'s Pydantic models. Do not edit by hand.',
  '// Change apps/api/src/care_plan_api/contract.py or packages/sune, then run: make types',
].join('\n');
const text = await compile(schema, 'UiContract', {
  bannerComment: banner,
  additionalProperties: false,
  unreachableDefinitions: true,
  style: { singleQuote: true },
});
const out = new URL('src/index.ts', here);
if (process.argv.includes('--check')) {
  const current = await readFile(out, 'utf8').catch(() => '');
  if (current !== text) {
    console.error('packages/ui-types/src/index.ts is stale. Run: make types');
    process.exit(1);
  }
} else {
  await writeFile(out, text);
  console.log('wrote packages/ui-types/src/index.ts');
}
