"use strict";

// Reaplica apenas a regra de associação nominal; não executa o modelo.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { readCsv } = require("./participacao");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "output/2026/bertweet_band/classificacao.csv");
const destination = path.join(root, "output/2026/bertweet_band/sensibilidade_limiar_candidatos.json");
const thresholds = [0.5, 0.6, 0.7];
const candidates = [
  { name: "Lula", field: "sentimento_lula_automatico" },
  { name: "Flávio Bolsonaro", field: "sentimento_flavio_automatico" },
];
const labels = ["positivo", "neutro", "negativo", "incerto", "sem_referencia"];
const thresholdRules = new Set(["mencao_nominal_unica_polaridade_geral", "probabilidade_baixa"]);

function targetField(row) {
  const present = candidates.filter(candidate => row[candidate.field] !== "sem_referencia");
  if (present.length !== 1) throw new Error(`Associação nominal inválida: ${row.message_id}`);
  return present[0].field;
}

function association(row, threshold, field) {
  if (!thresholdRules.has(row.regra_atribuicao)) return row[field];
  if (field !== targetField(row)) return "sem_referencia";
  const confidence = Number(row.confianca_modelo);
  if (!Number.isFinite(confidence)) throw new Error(`Confiança inválida: ${row.message_id}`);
  return confidence >= threshold ? row.sentimento_geral_automatico : "incerto";
}

const sourceBytes = fs.readFileSync(source);
const rows = readCsv(source).filter(row => row.bloco !== "1 parte");
const ids = new Set();
for (const row of rows) {
  if (!row.message_id || ids.has(row.message_id)) throw new Error("ID vazio ou duplicado no recorte");
  ids.add(row.message_id);
  for (const candidate of candidates) {
    if (!labels.includes(row[candidate.field])) throw new Error(`Rótulo desconhecido: ${row.message_id}`);
    if (association(row, 0.6, candidate.field) !== row[candidate.field]) {
      throw new Error(`A recomposição em 0,60 divergiu do CSV: ${row.message_id}`);
    }
  }
}

const scenarios = thresholds.map(threshold => {
  const byCandidate = candidates.map(candidate => {
    const counts = Object.fromEntries(labels.map(label => [label, 0]));
    for (const row of rows) counts[association(row, threshold, candidate.field)]++;
    const references = rows.length - counts.sem_referencia;
    const defined = counts.positivo + counts.neutro + counts.negativo;
    const polarized = counts.positivo + counts.negativo;
    if (Object.values(counts).reduce((sum, count) => sum + count, 0) !== rows.length ||
        defined + counts.incerto !== references) {
      throw new Error(`Totais incompatíveis para ${candidate.name} no limiar ${threshold}`);
    }
    return {
      candidate: candidate.name, ...counts, references, defined,
      coverage_of_references_pct: Number((100 * defined / references).toFixed(2)),
      positive_among_polarized_pct: polarized
        ? Number((100 * counts.positivo / polarized).toFixed(2)) : null,
    };
  });
  return {
    threshold, by_candidate: byCandidate,
    defined_messages: byCandidate.reduce((sum, candidate) => sum + candidate.defined, 0),
    coverage_of_all_messages_pct: Number((100 * byCandidate.reduce((sum, candidate) => sum + candidate.defined, 0) / rows.length).toFixed(2)),
  };
});

const changes = [[0.5, 0.6], [0.6, 0.7]].map(([lower, upper]) => ({
  from: lower, to: upper,
  by_candidate: candidates.map(candidate => ({
    candidate: candidate.name,
    became_uncertain: rows.filter(row =>
      labels.slice(0, 3).includes(association(row, lower, candidate.field)) &&
      association(row, upper, candidate.field) === "incerto").length,
  })),
}));

const baselineRuleCounts = {};
for (const row of rows) {
  baselineRuleCounts[row.regra_atribuicao] = (baselineRuleCounts[row.regra_atribuicao] || 0) + 1;
}

const report = {
  source: "output/2026/bertweet_band/classificacao.csv",
  source_sha256: createHash("sha256").update(sourceBytes).digest("hex"),
  recorte: "Mensagens comuns classificadas dos quatro blocos principais; exclui 1 parte e Super Chats",
  messages: rows.length,
  method: "Reaplicação da condição de probabilidade da regra nominal sobre as previsões gravadas, sem nova inferência",
  probability_precision: "Confiança gravada com seis casas decimais no CSV",
  baseline_rule_counts: baselineRuleCounts,
  scenarios,
  changes,
};
fs.writeFileSync(destination, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify(report, null, 2));
