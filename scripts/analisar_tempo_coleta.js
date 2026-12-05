"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readCsv } = require("./participacao");

const ROOT = path.resolve(__dirname, "..");
const SOURCE = path.join(ROOT, "output", "2026");
const FIGURES = path.join(ROOT, "docs", "tcc", "figures");
const FIVE_MINUTES = 300_000;
const fmtTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false,
});

function failUnless(condition, message) { if (!condition) throw new Error(message); }
function overlap(start, end, otherStart, otherEnd) {
  return Math.max(0, Math.min(end, otherEnd) - Math.max(start, otherStart));
}
function xml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function csvValue(value) { return `"${String(value).replaceAll('"', '""')}"`; }
function csv(rows) { return `\ufeff${rows.map(row => row.map(csvValue).join(",")).join("\r\n")}\r\n`; }
function percentage(value, total) { return total ? 100 * value / total : 0; }

function analyze() {
  const markers = JSON.parse(fs.readFileSync(path.join(SOURCE, "blocos.json"), "utf8"));
  const inventory = JSON.parse(fs.readFileSync(path.join(SOURCE, "blocos", "resumo_blocos.json"), "utf8"));
  const gapFile = JSON.parse(fs.readFileSync(path.join(SOURCE, "lacunas_coleta.json"), "utf8"));
  const raw = readCsv(path.join(SOURCE, "chat_ao_vivo.csv"));
  const predictions = new Map(readCsv(path.join(SOURCE, "bertweet_band", "classificacao.csv"))
    .map(item => [item.message_id, item.sentimento_geral_automatico]));
  const blocks = markers.filter(item => item.name !== "1 parte")
    .map(item => ({ ...item, start: Date.parse(item.started_at_utc), end: Date.parse(item.ended_at_utc) }))
    .sort((a, b) => a.start - b.start);
  failUnless(blocks.length === 4, "Esperados quatro blocos principais.");
  const gaps = gapFile.gaps.map(item => ({
    start: Date.parse(item.last_message_before_utc),
    end: Date.parse(item.first_message_after_utc),
    reason: item.reason,
  }));
  failUnless(gaps.length === 1, "Revisar o código para múltiplas lacunas antes de usar os resultados.");
  const gap = gaps[0];
  failUnless(gap.end > gap.start, "Lacuna inválida.");
  const inventoryByName = new Map(inventory.map(item => [item.name, item]));
  const exportedIds = new Set();
  const mainRecords = [];
  for (const item of inventory) {
    const filename = path.join(SOURCE, "blocos", item.file);
    const rows = readCsv(filename);
    failUnless(rows.length === item.messages, `Contagem divergente em ${item.file}.`);
    for (const row of rows) {
      failUnless(!exportedIds.has(row.message_id), `ID exportado mais de uma vez: ${row.message_id}`);
      exportedIds.add(row.message_id);
      if (item.name !== "1 parte") mainRecords.push({ ...row, block: item.name });
    }
  }
  failUnless(raw.length === 33_621 && exportedIds.size === 24_522, "Totais de origem/exportação divergentes.");
  const rawIds = new Set(raw.map(item => item.message_id));
  failUnless(rawIds.size === raw.length, "IDs duplicados no CSV bruto.");
  failUnless([...exportedIds].every(id => rawIds.has(id)), "Exportação contém ID ausente do arquivo bruto.");

  const outside = raw.filter(item => !exportedIds.has(item.message_id));
  const outsidePeriods = [
    { name: "Antes do Bloco 1", start: -Infinity, end: blocks[0].start, count: 0 },
    ...blocks.slice(0, -1).map((block, index) => ({
      name: `Intervalo ${index + 1}–${index + 2}`, start: block.end, end: blocks[index + 1].start, count: 0,
    })),
    { name: "Após as Considerações finais", start: blocks.at(-1).end, end: Infinity, count: 0 },
  ];
  for (const item of outside) {
    const time = Date.parse(item.published_at);
    failUnless(Number.isFinite(time), "Evento sem horário de publicação válido.");
    const period = outsidePeriods.find(candidate => time >= candidate.start && time < candidate.end);
    failUnless(period, `Evento não exportado dentro de bloco principal: ${item.message_id}`);
    period.count++;
  }
  failUnless(outside.length === 9_099 && outsidePeriods.reduce((sum, item) => sum + item.count, 0) === outside.length,
    "Não foi possível conciliar os eventos externos aos arquivos exportados.");

  const namedBlocks = blocks.map((block, index) => {
    const item = inventoryByName.get(block.name);
    failUnless(item, `Bloco ausente do índice: ${block.name}`);
    const durationMs = block.end - block.start;
    const gapMs = overlap(block.start, block.end, gap.start, gap.end);
    const rows = mainRecords.filter(row => row.block === block.name);
    const text = rows.filter(row => row.message_type === "textMessageEvent").length;
    failUnless(rows.length === item.messages && durationMs > 0, `Dados inválidos em ${block.name}`);
    return {
      name: index === 3 ? "Considerações finais" : block.name.replace(" - ", " -- "),
      startUtc: new Date(block.start).toISOString(), endUtc: new Date(block.end).toISOString(),
      startBrt: fmtTime.format(block.start), endBrt: fmtTime.format(block.end),
      durationMs, gapMs, observedMs: durationMs - gapMs,
      events: rows.length, text,
      textPerNominalMinute: text * 60_000 / durationMs,
      textPerObservedMinute: text * 60_000 / (durationMs - gapMs),
    };
  });
  failUnless(namedBlocks.reduce((sum, block) => sum + block.text, 0) === 23_477, "Total de mensagens comuns divergente.");
  const spanStart = blocks[0].start, spanEnd = blocks.at(-1).end;
  const spanMs = spanEnd - spanStart;
  const gapInSpanMs = overlap(spanStart, spanEnd, gap.start, gap.end);
  const markedMs = namedBlocks.reduce((sum, block) => sum + block.durationMs, 0);
  const gapInBlocksMs = namedBlocks.reduce((sum, block) => sum + block.gapMs, 0);

  const base = Math.floor(spanStart / FIVE_MINUTES) * FIVE_MINUTES;
  const last = Math.ceil(spanEnd / FIVE_MINUTES) * FIVE_MINUTES;
  const bins = [];
  for (let start = base; start < last; start += FIVE_MINUTES) {
    const end = start + FIVE_MINUTES;
    const marked = blocks.reduce((sum, block) => sum + overlap(start, end, block.start, block.end), 0);
    const blocked = blocks.reduce((sum, block) =>
      sum + overlap(Math.max(start, block.start), Math.min(end, block.end), gap.start, gap.end), 0);
    bins.push({ startUtc: new Date(start).toISOString(), startBrt: fmtTime.format(start), start, end,
      markedMs: marked, outsideKnownGapMs: marked - blocked,
      total: 0, positivo: 0, neutro: 0, negativo: 0 });
  }
  for (const item of mainRecords) {
    if (item.message_type !== "textMessageEvent") continue;
    const time = Date.parse(item.published_at);
    const index = Math.floor((time - base) / FIVE_MINUTES);
    const bin = bins[index];
    failUnless(bin && time >= bin.start && time < bin.end, "Mensagem fora das janelas temporais.");
    const label = predictions.get(item.message_id);
    failUnless(["positivo", "neutro", "negativo"].includes(label), `Previsão ausente: ${item.message_id}`);
    bin.total++;
    bin[label]++;
  }
  failUnless(bins.reduce((sum, bin) => sum + bin.total, 0) === 23_477, "Série temporal não concilia com os blocos.");
  const summary = {
    source: "chat_ao_vivo.csv, blocos.json, resumo_blocos.json, classificacao.csv e lacunas_coleta.json",
    timezone: "America/Sao_Paulo",
    scope: "Quatro blocos principais; intervalo experimental excluído da análise temporal.",
    rawEvents: raw.length, exportedEvents: exportedIds.size, outsideEvents: outside.length,
    outsidePeriods: outsidePeriods.map(({ name, start, end, count }) => ({
      name, startUtc: Number.isFinite(start) ? new Date(start).toISOString() : null,
      endUtc: Number.isFinite(end) ? new Date(end).toISOString() : null, count,
    })),
    blocks: namedBlocks,
    span: {
      startUtc: new Date(spanStart).toISOString(), endUtc: new Date(spanEnd).toISOString(),
      durationMs: spanMs, knownGapMs: gapInSpanMs, outsideKnownGapMs: spanMs - gapInSpanMs,
      coveragePercent: percentage(spanMs - gapInSpanMs, spanMs),
    },
    markedBlocks: {
      durationMs: markedMs, knownGapMs: gapInBlocksMs,
      outsideKnownGapMs: markedMs - gapInBlocksMs,
      coveragePercent: percentage(markedMs - gapInBlocksMs, markedMs),
    },
    knownGap: { startUtc: new Date(gap.start).toISOString(), endUtc: new Date(gap.end).toISOString(),
      durationMs: gap.end - gap.start, reason: gap.reason },
    bins: bins.map(({ startUtc, startBrt, markedMs: marked, outsideKnownGapMs, total, positivo, neutro, negativo }) =>
      ({ startUtc, startBrt, markedMs: marked, outsideKnownGapMs, total, positivo, neutro, negativo })),
  };
  return { summary, bins, blocks, gap, base, last };
}

function writeArtifacts(result) {
  const { summary, bins, blocks, gap, base, last } = result;
  fs.writeFileSync(path.join(SOURCE, "analise_temporal_coleta.json"), JSON.stringify(summary, null, 2) + "\n");
  fs.writeFileSync(path.join(SOURCE, "serie_temporal_5min.csv"), csv([
    ["inicio_utc", "inicio_brt", "milissegundos_em_blocos", "milissegundos_fora_lacuna_conhecida", "mensagens_comuns", "positivas", "neutras", "negativas"],
    ...summary.bins.map(bin => [bin.startUtc, bin.startBrt, bin.markedMs, bin.outsideKnownGapMs,
      bin.total, bin.positivo, bin.neutro, bin.negativo]),
  ]));
  fs.mkdirSync(FIGURES, { recursive: true });
  const axisStart = 112, axisEnd = 1360, axisWidth = axisEnd - axisStart;
  const scaleX = time => axisStart + (time - base) / (last - base) * axisWidth;
  const maxCount = Math.ceil(Math.max(...bins.map(bin => bin.total)) / 500) * 500;
  const volumeTop = 185, volumeBottom = 397;
  const polarTop = 492, polarBottom = 704;
  const binWidth = axisWidth / bins.length;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 850" width="1440" height="850">`,
    `<rect width="1440" height="850" fill="#ffffff"/>`,
    `<style>text{font-family:Arial,sans-serif;fill:#18334a}.title{font-size:29px;font-weight:700}.sub{font-size:17px;fill:#536576}.panel{font-size:22px;font-weight:700}.axis{font-size:16px;fill:#536576}.legend{font-size:16px}</style>`,
    `<text x="84" y="49" class="title">Mensagens e polaridade ao longo do debate</text>`,
    `<text x="84" y="81" class="sub">Mensagens comuns dos quatro blocos principais · janelas do relógio de cinco minutos · horário de Brasília</text>`,
    `<text x="84" y="165" class="panel">Quantidade de mensagens capturadas</text>`,
    `<text x="84" y="469" class="panel">Distribuição das previsões de polaridade (%)</text>`,
  ];
  for (let tick = 0; tick <= maxCount; tick += 500) {
    const y = volumeBottom - tick / maxCount * (volumeBottom - volumeTop);
    parts.push(`<line x1="${axisStart}" x2="${axisEnd}" y1="${y}" y2="${y}" stroke="#e5ebee"/>`);
    parts.push(`<text x="100" y="${y + 5}" class="axis" text-anchor="end">${tick}</text>`);
  }
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = polarBottom - tick / 100 * (polarBottom - polarTop);
    parts.push(`<line x1="${axisStart}" x2="${axisEnd}" y1="${y}" y2="${y}" stroke="#e5ebee"/>`);
    parts.push(`<text x="100" y="${y + 5}" class="axis" text-anchor="end">${tick}</text>`);
  }
  for (const [index, block] of blocks.entries()) {
    const x = scaleX(block.start), width = scaleX(block.end) - x;
    const label = ["Bloco 1", "Bloco 2", "Bloco 3", "Finais"][index];
    parts.push(`<rect x="${x}" y="111" width="${width}" height="24" rx="4" fill="${index % 2 ? "#e9f1f4" : "#eaf5f2"}"/>`);
    parts.push(`<text x="${x + width / 2}" y="129" class="axis" text-anchor="middle">${label}</text>`);
  }
  for (const bin of bins) {
    if (!bin.markedMs || !bin.total) continue;
    const x = scaleX(bin.start) + 3, width = binWidth - 6;
    const h = bin.total / maxCount * (volumeBottom - volumeTop);
    const partial = bin.outsideKnownGapMs < FIVE_MINUTES;
    parts.push(`<rect x="${x}" y="${volumeBottom - h}" width="${width}" height="${h}" fill="${partial ? "#8fc7bd" : "#137b6b"}"/>`);
    let y = polarBottom;
    for (const [key, color] of [["negativo", "#c14d60"], ["neutro", "#a7b5be"], ["positivo", "#14826e"]]) {
      const height = bin[key] / bin.total * (polarBottom - polarTop);
      y -= height;
      parts.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${color}"/>`);
    }
  }
  const gapX = scaleX(gap.start), gapWidth = scaleX(gap.end) - gapX;
  parts.push(`<rect x="${gapX}" y="139" width="${gapWidth}" height="${polarBottom - 139}" fill="#f3c9cf" opacity="0.38"/>`);
  parts.push(`<line x1="${gapX}" x2="${gapX}" y1="139" y2="${polarBottom}" stroke="#a62f47" stroke-width="2" stroke-dasharray="6 5"/>`);
  parts.push(`<line x1="${gapX + gapWidth}" x2="${gapX + gapWidth}" y1="139" y2="${polarBottom}" stroke="#a62f47" stroke-width="2" stroke-dasharray="6 5"/>`);
  parts.push(`<text x="${gapX + gapWidth / 2}" y="158" class="axis" text-anchor="middle" fill="#a62f47">Lacuna</text>`);
  for (let time = base; time <= last; time += 600_000) {
    const x = scaleX(time);
    parts.push(`<line x1="${x}" x2="${x}" y1="${polarBottom}" y2="${polarBottom + 7}" stroke="#526a78"/>`);
    parts.push(`<text x="${x}" y="${polarBottom + 29}" class="axis" text-anchor="middle">${xml(fmtTime.format(time))}</text>`);
  }
  parts.push(`<rect x="84" y="774" width="17" height="17" fill="#137b6b"/><text x="109" y="789" class="legend">Janela completa</text>`);
  parts.push(`<rect x="283" y="774" width="17" height="17" fill="#8fc7bd"/><text x="308" y="789" class="legend">Janela parcial</text>`);
  parts.push(`<rect x="481" y="774" width="17" height="17" fill="#c14d60"/><text x="506" y="789" class="legend">Negativa</text>`);
  parts.push(`<rect x="635" y="774" width="17" height="17" fill="#a7b5be"/><text x="660" y="789" class="legend">Neutra</text>`);
  parts.push(`<rect x="761" y="774" width="17" height="17" fill="#14826e"/><text x="786" y="789" class="legend">Positiva</text>`);
  parts.push(`<rect x="913" y="774" width="17" height="17" fill="#f3c9cf"/><text x="938" y="789" class="legend">Lacuna conhecida</text>`);
  parts.push(`<text x="84" y="824" class="sub">Janelas parciais cruzam limites de bloco ou a interrupção; alturas mostram contagens, sem correção pelo tempo disponível.</text>`);
  parts.push(`</svg>`);
  fs.writeFileSync(path.join(FIGURES, "serie-temporal-coleta-2026.svg"), parts.join("\n") + "\n");

  const chart = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 570" width="1200" height="570">`,
    `<rect width="1200" height="570" fill="#ffffff"/>`,
    `<style>text{font-family:Arial,sans-serif;fill:#18334a}.title{font-size:27px;font-weight:700}.sub{font-size:16px;fill:#536576}.head{font-size:18px;font-weight:700}.row{font-size:18px}.value{font-size:20px;font-weight:700}</style>`,
    `<text x="52" y="48" class="title">Volume e ritmo de mensagens nos quatro blocos</text>`,
    `<text x="52" y="78" class="sub">Mensagens comuns capturadas · taxa calculada pela duração marcada de cada bloco</text>`,
    `<text x="280" y="128" class="head">Mensagens</text>`,
    `<text x="749" y="128" class="head">Mensagens por minuto</text>`,
  ];
  for (const [index, block] of summary.blocks.entries()) {
    const y = 166 + index * 82;
    const barCount = block.text / 11_000 * 353;
    const barRate = block.textPerNominalMinute / 350 * 331;
    chart.push(`<text x="52" y="${y + 19}" class="row">${xml(block.name.replace(" -- ", " – "))}</text>`);
    chart.push(`<rect x="280" y="${y}" width="353" height="27" rx="5" fill="#e6efed"/>`);
    chart.push(`<rect x="280" y="${y}" width="${barCount}" height="27" rx="5" fill="#157d6e"/>`);
    chart.push(`<text x="646" y="${y + 21}" class="value">${block.text.toLocaleString("pt-BR")}</text>`);
    chart.push(`<rect x="749" y="${y}" width="331" height="27" rx="5" fill="#e6efed"/>`);
    chart.push(`<rect x="749" y="${y}" width="${barRate}" height="27" rx="5" fill="${index === 1 ? "#ae7a38" : "#246d9b"}"/>`);
    chart.push(`<text x="1092" y="${y + 21}" class="value">${block.textPerNominalMinute.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</text>`);
  }
  chart.push(`<line x1="52" x2="1148" y1="499" y2="499" stroke="#dbe5e6"/>`);
  chart.push(`<text x="52" y="526" class="sub">O Bloco 2 inclui 8 min 26 s de lacuna conhecida; sua taxa nominal não representa todo o fluxo publicado.</text>`);
  chart.push(`</svg>`);
  fs.writeFileSync(path.join(FIGURES, "mensagens-comuns-por-bloco.svg"), chart.join("\n") + "\n");
  console.log(JSON.stringify({ outsidePeriods: summary.outsidePeriods, blocks: summary.blocks,
    span: summary.span, markedBlocks: summary.markedBlocks, knownGap: summary.knownGap }, null, 2));
}

writeArtifacts(analyze());
