"use strict";

// Migração única dos CSVs coletados em 2026. Preserva textos, horários e IDs
// de mensagem para manter a ligação com as classificações já produzidas.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, createHmac } = require("node:crypto");
const { readCsv } = require("./participacao");

const ROOT = path.resolve(__dirname, "..");
const OUTPUT = path.join(ROOT, "output", "2026");
const OLD_FIELDS = ["message_id", "video_id", "live_chat_id", "published_at", "received_at_utc",
  "message_type", "text", "author_channel_id", "author_name", "author_is_moderator",
  "author_is_owner", "author_is_verified", "author_is_member"];
const NEW_FIELDS = OLD_FIELDS.filter(field => !["author_channel_id", "author_name"].includes(field));
NEW_FIELDS.splice(7, 0, "author_pseudonym");

function keyFromEnv() {
  const envPath = path.join(ROOT, ".env");
  const env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const line = env.split(/\r?\n/).find(item => item.startsWith("PSEUDONYMIZATION_KEY="));
  const value = process.env.PSEUDONYMIZATION_KEY || line?.slice("PSEUDONYMIZATION_KEY=".length) || "";
  if (!/^[a-fA-F0-9]{64}$/.test(value)) throw new Error("PSEUDONYMIZATION_KEY precisa ter 64 caracteres hexadecimais");
  return Buffer.from(value, "hex");
}

function pseudonym(channelId, key) {
  if (!channelId) return "";
  return "conta_" + createHmac("sha256", key).update("eleisent-author-v1\0" + channelId).digest("hex").slice(0, 32);
}

function hash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function csvContent(rows) {
  return "\ufeff" + [NEW_FIELDS.join(","), ...rows.map(row => NEW_FIELDS.map(field => csvCell(row[field])).join(","))].join("\r\n") + "\r\n";
}
function walkJson(folder, found = []) {
  for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, item.name);
    if (item.isDirectory()) walkJson(file, found);
    else if (item.name.endsWith(".json")) found.push(file);
  }
  return found;
}

function migrate() {
  const key = keyFromEnv();
  const index = JSON.parse(fs.readFileSync(path.join(OUTPUT, "blocos", "resumo_blocos.json"), "utf8"));
  const csvFiles = [path.join(OUTPUT, "chat_ao_vivo.csv"),
    ...index.map(block => path.join(OUTPUT, "blocos", block.file))];
  const prepared = [];
  const hashes = new Map();
  const accountCodes = new Map();
  const codes = new Set();
  let rawMessageIds;
  try {
    for (const [fileIndex, file] of csvFiles.entries()) {
      const originalBytes = fs.readFileSync(file);
      const rows = readCsv(file);
      if (!rows.length || JSON.stringify(Object.keys(rows[0])) !== JSON.stringify(OLD_FIELDS)) {
        throw new Error(`Esquema original inesperado: ${path.relative(ROOT, file)}`);
      }
      if (fileIndex === 0) rawMessageIds = new Set(rows.map(row => row.message_id));
      else if (rows.some(row => !rawMessageIds.has(row.message_id))) {
        throw new Error(`Bloco contém ID de mensagem ausente do bruto: ${path.basename(file)}`);
      }
      const changed = rows.map(row => {
        const id = row.author_channel_id;
        if (!id) throw new Error(`ID de canal vazio em ${path.basename(file)}`);
        const code = pseudonym(id, key);
        if (accountCodes.has(id) && accountCodes.get(id) !== code) throw new Error("Pseudônimo instável");
        if (!accountCodes.has(id) && codes.has(code)) throw new Error("Colisão de pseudônimos");
        accountCodes.set(id, code);
        codes.add(code);
        const result = { ...row, author_pseudonym: code };
        delete result.author_channel_id;
        delete result.author_name;
        return result;
      });
      const temporary = `${file}.pseudonym.tmp`;
      const newBytes = Buffer.from(csvContent(changed), "utf8");
      fs.writeFileSync(temporary, newBytes);
      prepared.push({ file, temporary, rows: rows.length });
      const reread = readCsv(temporary);
      if (reread.length !== rows.length || reread.some((row, i) =>
        row.message_id !== rows[i].message_id || row.text !== rows[i].text ||
        row.published_at !== rows[i].published_at || row.author_pseudonym !== changed[i].author_pseudonym)) {
        throw new Error(`Verificação do CSV falhou: ${path.basename(file)}`);
      }
      hashes.set(hash(originalBytes), hash(newBytes));
    }
    const metadata = walkJson(OUTPUT).map(file => {
      const original = fs.readFileSync(file, "utf8");
      let changed = original;
      for (const [oldHash, newHash] of hashes) changed = changed.replaceAll(oldHash, newHash);
      if (changed === original) return null;
      JSON.parse(changed);
      const temporary = `${file}.pseudonym.tmp`;
      fs.writeFileSync(temporary, changed, "utf8");
      return { file, temporary };
    }).filter(Boolean);
    for (const item of prepared) fs.renameSync(item.temporary, item.file);
    for (const item of metadata) fs.renameSync(item.temporary, item.file);
    console.log(JSON.stringify({ csvFiles: prepared.length, rawEvents: prepared[0].rows,
      blockEvents: prepared.slice(1).reduce((sum, item) => sum + item.rows, 0),
      distinctAccounts: accountCodes.size, metadataFiles: metadata.length }));
  } catch (error) {
    for (const item of prepared) if (fs.existsSync(item.temporary)) fs.unlinkSync(item.temporary);
    for (const file of walkJson(OUTPUT)) if (fs.existsSync(`${file}.pseudonym.tmp`)) fs.unlinkSync(`${file}.pseudonym.tmp`);
    throw error;
  }
}

if (require.main === module) migrate();
module.exports = { pseudonym, migrate };
