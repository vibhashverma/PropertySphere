import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApi } from './openapi.js';
import { buildPostman } from './postman.js';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/api');
fs.mkdirSync(out, { recursive: true });
const spec = buildOpenApi();
fs.writeFileSync(path.join(out, 'openapi.json'), JSON.stringify(spec, null, 2) + '\n');
fs.writeFileSync(path.join(out, 'PropertySphere.postman_collection.json'), JSON.stringify(buildPostman(), null, 2) + '\n');
const ops = Object.values<any>(spec.paths).reduce((n, p) => n + Object.keys(p).length, 0);
console.log(`wrote docs/api/openapi.json (${Object.keys(spec.paths).length} paths, ${ops} operations) and the Postman collection`);
