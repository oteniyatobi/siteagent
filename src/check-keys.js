// node src/check-keys.js
// For every added site: does it have its own API key, and does Anthropic accept it?
// Prints only yes or no, never the key. The check lists models, which costs nothing,
// so it can't tell whether the account has credit left.
import { readdir } from "node:fs/promises";
import { keyClient, keyName } from "./answer.js";
import { defaultDataDir } from "./store.js";

const dataDir = defaultDataDir();
const ids = (await readdir(dataDir).catch(() => []))
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.slice(0, -5));
if (!ids.length) console.log(`No sites in ${dataDir}`);

for (const id of ids) {
  const name = keyName(id);
  const key = process.env[name]?.trim();
  if (!key) {
    console.log(`${id}: no own key (set ${name}). Its visitors get matching passages only, unless the server has a shared key.`);
    continue;
  }
  try {
    await keyClient(key).models.list({ limit: 1 });
    console.log(`${id}: own key works`);
  } catch (error) {
    console.log(`${id}: own key refused (${error.status ?? error.name}). Ask the business for a new key.`);
  }
}
