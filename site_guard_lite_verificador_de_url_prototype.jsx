import React, { useMemo, useState, useEffect } from "react";
import { motion } from "framer-motion";
import { ShieldCheck, ShieldAlert, AlertTriangle, LinkIcon, History, Download, Info } from "lucide-react";

// --- Tiny helper: Levenshtein distance (for typosquatting signals)
function levenshtein(a, b) {
  const an = a?.length ?? 0;
  const bn = b?.length ?? 0;
  if (an === 0) return bn;
  if (bn === 0) return an;
  const matrix = Array.from({ length: an + 1 }, () => new Array(bn + 1).fill(0));
  for (let i = 0; i <= an; i++) matrix[i][0] = i;
  for (let j = 0; j <= bn; j++) matrix[0][j] = j;
  for (let i = 1; i <= an; i++) {
    for (let j = 1; j <= bn; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[an][bn];
}

// Known big brands to detect lookalikes (extend later via API)
const BRAND_CANONICAL = [
  "google", "facebook", "instagram", "whatsapp", "mercadolivre", "bancoitau", "nubank",
  "bradesco", "caixa", "santander", "amazon", "americanas", "magalu", "shopee", "gov"
];

// Risky TLDs (heuristic; can be tuned). Not a ban list — just signal.
const RISKY_TLDS = new Set([
  "xyz", "top", "gq", "tk", "cf", "ga", "ml", "quest", "rest", "cam", "cyou", "icu", "click",
  "live", "fit", "space", "work", "store", "buzz", "bar", "pics", "win", "men"
]);

// Safer/mature TLDs (signal reduces risk a bit)
const TRUST_TLDS = new Set(["com", "com.br", "org", "gov.br", "edu", "edu.br", "net", "org.br"]);

function parseURL(raw) {
  try {
    // normalize missing scheme
    const hasScheme = /^https?:\/\//i.test(raw.trim());
    const url = new URL(hasScheme ? raw.trim() : `https://${raw.trim()}`);
    return url;
  } catch (e) {
    return null;
  }
}

function tldFromHost(host) {
  const parts = host.split(".");
  if (parts.length < 2) return host;
  // handle .com.br etc.
  const last = parts[parts.length - 1];
  const penult = parts[parts.length - 2];
  const tld = (last.length <= 3 && penult && ["com", "org", "gov", "edu", "net"].includes(penult))
    ? `${penult}.${last}`
    : last;
  return tld;
}

function scoreURL(raw) {
  const url = parseURL(raw);
  if (!url) return { ok: false, errors: ["URL inválida"], score: 100, verdict: "não confiável", reasons: ["Formato de URL inválido"], checks: {} };

  const reasons = [];
  const checks = {};
  let score = 0; // 0 (bom) → 100 (ruim)

  // Scheme
  checks.https = url.protocol === "https:";
  if (!checks.https) { score += 20; reasons.push("Sem HTTPS (cadeado)"); }

  // Host basics
  const host = url.hostname;
  const hostLength = host.length;
  if (hostLength > 45) { score += 5; reasons.push("Domínio muito longo"); }
  if (/\d{3,}/.test(host)) { score += 8; reasons.push("Muitos números no domínio"); }
  if (host.includes("--") || host.split("-").length > 3) { score += 6; reasons.push("Hífens em excesso no domínio"); }
  const subLevels = host.split(".").length - 1; // dot count
  if (subLevels >= 3) { score += 8; reasons.push("Subdomínios demais"); }

  // TLD signals
  const tld = tldFromHost(host);
  checks.tld = tld;
  if (RISKY_TLDS.has(tld)) { score += 12; reasons.push(`TLD arriscado (.${tld})`); }
  if (TRUST_TLDS.has(tld)) { score -= 6; reasons.push(`TLD comum/conhecido (.${tld})`); }

  // Path & query signals
  const path = (url.pathname + url.search).toLowerCase();
  const sensitive = ["login", "senha", "cartao", "pix", "boleto", "premio", "sorteio", "resgate", "brinde"]; 
  if (sensitive.some(s => path.includes(s))) {
    score += 10;
    reasons.push("Caminho com termos sensíveis (ex.: login, pix, boleto)");
  }

  // Keyword bait
  const bait = ["gratis", "90%", "oferta", "desconto", "urgente", "ganhe", "tempo-limitado", "imediato", "clique-aqui"];
  if (bait.some(s => path.includes(s))) {
    score += 8;
    reasons.push("Palavras de isca comercial no endereço");
  }

  // Brand lookalike (typosquatting)
  const bare = host.replace(/^www\./, "").split(".")[0];
  const minDistance = Math.min(...BRAND_CANONICAL.map(b => levenshtein(bare, b)));
  if (minDistance === 1) { score += 8; reasons.push("Possível imitação de marca (typosquatting)"); }
  else if (minDistance === 2) { score += 4; reasons.push("Semelhança com marca conhecida"); }
  checks.brandDistance = minDistance;

  // Heuristic on newly-minted promo subdomains like promo-oferta-app.site
  if (/promo|oferta|bonus|gift|present|cupom/.test(host)) { score += 6; reasons.push("Domínio com apelo promocional"); }

  // Normalize score bounds
  score = Math.max(0, Math.min(100, score));

  // Verdict
  let verdict = "confiável";
  if (score >= 45 && score < 70) verdict = "duvidoso";
  if (score >= 70) verdict = "não confiável";

  return { ok: true, url: url.toString(), host, tld, score, verdict, reasons, checks };
}

function badge(verdict) {
  const map = {
    "confiável": { Icon: ShieldCheck, tone: "bg-emerald-100 text-emerald-700 border-emerald-300" },
    "duvidoso": { Icon: AlertTriangle, tone: "bg-amber-100 text-amber-800 border-amber-300" },
    "não confiável": { Icon: ShieldAlert, tone: "bg-rose-100 text-rose-800 border-rose-300" }
  };
  return map[verdict] ?? map["duvidoso"];
}

const initialExamples = [
  "mercadolivre.com.br/ofertas",
  "mercadolivre-oferta-br.com/ganhe/pix",
  "gov.br",
  "faceb00k-login.xyz/bonus",
  "loja-segura.com.br",
  "siteduvidoso.top/pix",
];

export default function App() {
  const [input, setInput] = useState("");
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    const saved = localStorage.getItem("sg_history");
    if (saved) setHistory(JSON.parse(saved));
  }, []);

  useEffect(() => {
    localStorage.setItem("sg_history", JSON.stringify(history));
  }, [history]);

  function analyze() {
    const r = scoreURL(input);
    setResult(r);
    if (r.ok) {
      setHistory(h => [{ date: new Date().toISOString(), url: r.url, verdict: r.verdict, score: r.score }, ...h].slice(0, 50));
    }
  }

  function exportCSV() {
    const rows = [["dataISO", "url", "veredito", "score"]].concat(
      history.map(h => [h.date, h.url, h.verdict, h.score])
    );
    const csv = rows.map(r => r.map(v => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `siteguard-historico-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white p-6">
      <div className="max-w-4xl mx-auto">
        <header className="mb-6">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900">SiteGuard Lite</h1>
          <p className="text-slate-600 mt-1">Cheque rápido de confiabilidade de URL — classificação: <span className="font-semibold">Confiável</span>, <span className="font-semibold">Duvidoso</span> ou <span className="font-semibold">Não confiável</span>.</p>
        </header>

        <div className="grid gap-4 md:grid-cols-[1fr_auto] items-end">
          <div className="">
            <label className="text-sm font-medium text-slate-700">URL do site</label>
            <input
              placeholder="ex.: https://exemplo.com/oferta"
              value={input}
              onChange={e => setInput(e.target.value)}
              className="w-full mt-1 rounded-2xl border border-slate-300 px-4 py-3 outline-none focus:ring-4 focus:ring-sky-200"
            />
            <div className="flex flex-wrap gap-2 mt-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1"><Info className="w-3.5 h-3.5"/> Dica: cole apenas o domínio se preferir.</span>
            </div>
          </div>
          <button onClick={analyze} className="rounded-2xl px-6 py-3 bg-sky-600 text-white font-semibold shadow hover:bg-sky-700 active:scale-[.99] flex items-center gap-2 justify-center">
            <LinkIcon className="w-5 h-5"/> Analisar
          </button>
        </div>

        {/* Examples */}
        <div className="mt-3 flex flex-wrap gap-2">
          {initialExamples.map((ex) => (
            <button key={ex} onClick={() => setInput(ex)} className="text-xs px-3 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200">{ex}</button>
          ))}
        </div>

        {/* Result */}
        {result && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
            <ResultCard result={result} />
          </motion.div>
        )}

        {/* History */}
        <section className="mt-8">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-slate-800 flex items-center gap-2"><History className="w-5 h-5"/> Histórico</h2>
            <button onClick={exportCSV} className="text-sm inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-300 hover:bg-slate-50"><Download className="w-4 h-4"/> Exportar CSV</button>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left p-3">Data</th>
                  <th className="text-left p-3">URL</th>
                  <th className="text-left p-3">Veredito</th>
                  <th className="text-left p-3">Score</th>
                </tr>
              </thead>
              <tbody>
                {history.length === 0 ? (
                  <tr><td className="p-3 text-slate-500" colSpan={4}>Nenhuma análise ainda.</td></tr>
                ) : history.map((h, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="p-3">{new Date(h.date).toLocaleString()}</td>
                    <td className="p-3 break-all">{h.url}</td>
                    <td className="p-3"><VerdictPill verdict={h.verdict}/></td>
                    <td className="p-3">{h.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Footer note */}
        <p className="text-xs text-slate-500 mt-6">Este é um protótipo local (offline). Para checagens avançadas (idade do domínio, listas de bloqueio, reputação), conecte APIs como WhoisXML, Google Safe Browsing, PhishTank etc. </p>
      </div>
    </div>
  );
}

function VerdictPill({ verdict }) {
  const { Icon, tone } = badge(verdict);
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium ${tone}`}>
      <Icon className="w-3.5 h-3.5"/> {verdict}
    </span>
  );
}

function Progress({ value }) {
  return (
    <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
      <div className="h-full bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-600" style={{ width: `${value}%` }} />
    </div>
  );
}

function ResultCard({ result }) {
  const { Icon, tone } = badge(result.verdict);
  return (
    <div className="rounded-3xl border border-slate-200 p-5 shadow-sm bg-white">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icon className={`w-6 h-6`} />
          <h3 className="text-xl font-semibold">Veredito: <span className="capitalize">{result.verdict}</span></h3>
        </div>
        <div className="text-right">
          <div className="text-sm text-slate-600">Risco</div>
          <div className="text-2xl font-bold">{result.score}</div>
        </div>
      </div>

      <div className="mt-4"><Progress value={result.score}/></div>

      <div className="mt-4 grid md:grid-cols-3 gap-3">
        <InfoTile label="URL analisada" value={result.url} />
        <InfoTile label="Domínio" value={result.host} />
        <InfoTile label="TLD" value={result.tld} />
      </div>

      <div className="mt-4">
        <h4 className="text-sm font-semibold text-slate-700 mb-2">Motivos</h4>
        {result.reasons.length === 0 ? (
          <p className="text-sm text-slate-600">Sem sinais relevantes. Ainda assim, mantenha cautela.</p>
        ) : (
          <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
            {result.reasons.map((r, i) => <li key={i}>{r}</li>)}
          </ul>
        )}
      </div>

      <div className="mt-4 text-xs text-slate-500">
        <p>Observação: "confiável" ≠ garantia absoluta. Use junto de antivírus e bom senso. </p>
      </div>
    </div>
  );
}

function InfoTile({ label, value }) {
  return (
    <div className="rounded-2xl border border-slate-200 p-3 bg-slate-50">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-sm font-medium break-words">{value}</div>
    </div>
  );
}
