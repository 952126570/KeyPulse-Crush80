import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'via-app/public/definitions');
const ids = [839864405, 839864456];
const indexPath = path.join(root, 'supported_kbs.json');
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));

for (const id of ids) {
  const definitionPath = path.join(root, 'v3', `${id}.json`);
  if (!fs.existsSync(definitionPath)) {
    throw new Error(`Missing built Crush 80 definition: ${definitionPath}`);
  }
}

index.vendorProductIds = {v2: [], v3: ids};
fs.writeFileSync(indexPath, JSON.stringify(index));

const namesPath = path.join(root, 'keyboard_names.json');
if (fs.existsSync(namesPath)) {
  const allNames = JSON.parse(fs.readFileSync(namesPath, 'utf8'));
  const names = Object.fromEntries(
    ids.map((id) => [id, allNames[id] ?? 'Crush 80']),
  );
  fs.writeFileSync(namesPath, JSON.stringify(names));
}

console.log(`Kept Crush 80 definitions: ${ids.join(', ')}`);
