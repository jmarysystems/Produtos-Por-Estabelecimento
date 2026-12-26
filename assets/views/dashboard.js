// Dashboard de oportunidades (mesmo modelo do HTML de oportunidades):
// abas Preço de Venda = 0, Preço de Venda <= Preço de Custo,
// Top 20 Excessos para Transferir, Top 20 Rupturas para Transferir e
// Top 20 Rupturas para Comprar. Dados ao vivo do Supabase.
// Giro: venda média diária = quantidade set+out+nov/2026 ÷ 91 dias;
// cobertura = estoque ÷ média; excesso > 45 dias; ruptura < 5 dias;
// compra até 5 dias; transferência origem >45d → destino <5d limitada ao
// excedente da origem acima de 30 dias. Exclusões de giro: HORTIFRUTI,
// SKUs 100255/100104 e prefixo TX. Preço/margem excluem UC (uso e consumo).
import { sb } from '../api.js?v=20261205g';
import * as ui from '../ui.js?v=20261205g';

const LOJAS = [
  ['b7a4f02e-581b-4e60-9beb-917b9cf7f94c', 'Loja 01 · Jerusalém'],
  ['d51d158a-d7c3-4212-a151-95162e36db43', 'Loja 02 · Santana'],
  ['42ad3c3e-ea4b-4eaa-8a46-86caa79e5a0f', 'Loja 03 · Fluminense'],
  ['e7b34df9-e875-416b-af68-3d63ef3302f2', 'Loja 04 · Aracapé'],
];
const LOJA_NOME = Object.fromEntries(LOJAS);
const DIAS = 91;
const EXCLUIR_SKUS = new Set(['100255', '100104']);
const num = (v) => Number(v) || 0;
const brl = (v) => (v == null ? '—' : num(v).toLocaleString('pt-BR',
  { style: 'currency', currency: 'BRL' }));
const nu = (v, d = 0) => (v == null ? '—' : num(v).toLocaleString('pt-BR',
  { minimumFractionDigits: d, maximumFractionDigits: d }));
const cobFmt = (c) => (c == null ? 'sem giro' : c > 999 ? '>999 d' : `${nu(c)} d`);

async function buscarFragmento(tabela, select, aplicar, faixa, aoCarregar) {
  // Paginação por chave (id > último) dentro de uma faixa de ids: sem count
  // exact e sem offset profundo, que estouram o statement_timeout do
  // usuário autenticado.
  const linhas = [];
  let ultimoId = null;
  for (;;) {
    let q = sb.from(tabela).select(select).order('id').limit(500);
    if (aplicar) q = aplicar(q);
    if (faixa) {
      q = q.gte('id', faixa[0]);
      if (faixa[1]) q = q.lt('id', faixa[1]);
    }
    if (ultimoId) q = q.gt('id', ultimoId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    linhas.push(...data);
    ultimoId = data[data.length - 1].id;
    if (aoCarregar) aoCarregar(data.length);
    if (data.length < 500) break;
  }
  return linhas;
}

async function buscarTudo(tabela, select, aplicar, progresso, fragmentos = 4) {
  // O dashboard lê ~191 mil registros (estoque 77.774 + produtos ativos
  // 28.179 + vendas set–nov 85.234, posição 13/12/2026). Em uma cadeia
  // única seriam 86 páginas sequenciais só de vendas. Dividindo cada
  // tabela em 4 faixas de id buscadas em paralelo, a cadeia mais longa
  // cai para ~22 páginas, sem offset profundo.
  let carregadas = 0;
  const aoCarregar = progresso
    ? (n) => { carregadas += n; progresso(carregadas); }
    : null;
  if (fragmentos <= 1) {
    return buscarFragmento(tabela, select, aplicar, null, aoCarregar);
  }
  const passo = 16 / fragmentos;
  const faixas = Array.from({ length: fragmentos }, (_, i) => {
    const lo = `${(i * passo).toString(16)}0000000-0000-0000-0000-000000000000`;
    const hi = i === fragmentos - 1
      ? null
      : `${((i + 1) * passo).toString(16)}0000000-0000-0000-0000-000000000000`;
    return [lo, hi];
  });
  const partes = await Promise.all(faixas.map((faixa) =>
    buscarFragmento(tabela, select, aplicar, faixa, aoCarregar)));
  return partes.flat();
}

function analisar(ppe, produtos, categorias, vendas) {
  const prod = new Map(produtos.map((p) => [p.id, p]));
  const cat = new Map(categorias.map((c) => [c.id,
    (c.descricao || 'SEM CATEGORIA').trim().toUpperCase()]));
  const vendaQtd = new Map();
  const topMap = new Map();
  for (const v of vendas) {
    const k = `${v.loja_id}|${v.produto_id}`;
    vendaQtd.set(k, (vendaQtd.get(k) || 0) + num(v.quantidade));
    if (true) { // set+out+nov/2026
      if (!topMap.has(k)) {
        topMap.set(k, { loja_id: v.loja_id, produto_id: v.produto_id, qtd: 0, valor: 0 });
      }
      const t = topMap.get(k);
      t.qtd += num(v.quantidade);
      t.valor += num(v.valor_venda);
    }
  }
  const topVendas = [...topMap.values()].map((t) => {
    const p = prod.get(t.produto_id);
    if (!p) return null;
    return { ...t, sku: String(p.sku), descricao: (p.descricao || '').trim(),
      categoria: cat.get(p.categoria_id) || 'SEM CATEGORIA' };
  }).filter(Boolean);
  const itens = [];
  for (const r of ppe) {
    const p = prod.get(r.produto_id);
    if (!p) continue;
    const desc = (p.descricao || '').trim();
    const categoria = cat.get(p.categoria_id) || 'SEM CATEGORIA';
    const custo = num(r.custo_ultima_entrada) || num(r.custo_reposicao) || num(r.custo_ultima_compra);
    const preco = num(r.preco_online);
    const estoque = num(r.estoque);
    const media = (vendaQtd.get(`${r.loja_id}|${r.produto_id}`) || 0) / DIAS;
    itens.push({
      loja_id: r.loja_id, loja: LOJA_NOME[r.loja_id] || r.loja_id,
      produto_id: r.produto_id, sku: String(p.sku), descricao: desc, categoria,
      estoque, preco, custo, media,
      cobertura: media > 0 ? estoque / media : null,
      valor_estoque: Math.max(estoque, 0) * custo,
      excl_giro: categoria === 'HORTIFRUTI' || EXCLUIR_SKUS.has(String(p.sku))
        || desc.toUpperCase().startsWith('TX '),
      uc: desc.toUpperCase().startsWith('UC '),
    });
  }

  // Transferências (alocação gulosa, sem duplicar origem/destino)
  const porProduto = new Map();
  for (const it of itens) {
    if (!it.excl_giro && it.media > 0 && it.cobertura != null) {
      if (!porProduto.has(it.produto_id)) porProduto.set(it.produto_id, []);
      porProduto.get(it.produto_id).push(it);
    }
  }
  const transferencias = [];
  const recebido = new Map();
  for (const [pid, lst] of porProduto) {
    const destinos = lst.filter((i) => i.cobertura < 5);
    const origens = lst.filter((i) => i.cobertura > 45);
    if (!destinos.length || !origens.length) continue;
    const surplus = new Map(origens.map((o) => [o.loja_id, o.estoque - o.media * 30]));
    destinos.sort((a, b) => -((a.media * 5 - a.estoque) * (a.custo || a.preco || 0))
      + ((b.media * 5 - b.estoque) * (b.custo || b.preco || 0)));
    for (const d of destinos) {
      let need = d.media * 5 - d.estoque;
      if (need <= 0) continue;
      for (const o of [...origens].sort((a, b) => surplus.get(b.loja_id) - surplus.get(a.loja_id))) {
        if (need <= 0) break;
        if (o.loja_id === d.loja_id || surplus.get(o.loja_id) <= 0) continue;
        const q = Math.round(Math.min(need, surplus.get(o.loja_id)) * 1000) / 1000;
        if (q <= 0) continue;
        surplus.set(o.loja_id, surplus.get(o.loja_id) - q);
        need -= q;
        const custo = o.custo || d.custo || o.preco || d.preco;
        transferencias.push({
          produto_id: pid, sku: d.sku, descricao: d.descricao, categoria: d.categoria,
          origem_id: o.loja_id, origem: o.loja, destino_id: d.loja_id, destino: d.loja,
          estoque_origem: o.estoque, cob_origem: o.cobertura,
          estoque_destino: d.estoque, cob_destino: d.cobertura,
          qtd: q, custo, valor: q * custo,
        });
        const k = `${d.loja_id}|${pid}`;
        recebido.set(k, (recebido.get(k) || 0) + q);
      }
    }
  }
  transferencias.sort((a, b) => b.valor - a.valor);

  const origensPorDestino = new Map();
  for (const t of transferencias) {
    const k = `${t.destino_id}|${t.sku}`;
    if (!origensPorDestino.has(k)) origensPorDestino.set(k, []);
    origensPorDestino.get(k).push(t);
  }
  const precoZero = [], precoCusto = [], compra = [], rupturaTransf = [];
  let excessoItens = 0, excessoValor = 0, rupturaItens = 0;
  for (const it of itens) {
    if (!it.excl_giro && it.media > 0 && it.cobertura != null) {
      if (it.cobertura > 45) {
        excessoItens += 1;
        excessoValor += (it.estoque - it.media * 45) * it.custo;
      }
      if (it.cobertura < 5) {
        rupturaItens += 1;
        const need = it.media * 5 - it.estoque;
        const rec = recebido.get(`${it.loja_id}|${it.produto_id}`) || 0;
        if (rec > 0) {
          rupturaTransf.push({ ...it, necessidade: need, recebido: rec,
            valor_recebido: rec * it.custo,
            origens: origensPorDestino.get(`${it.loja_id}|${it.sku}`) || [] });
        }
        const falta = need - rec;
        if (falta > 0.001) {
          compra.push({ ...it, qtd_sugerida: Math.round(falta * 1000) / 1000,
            valor_compra: falta * it.custo });
        }
      }
    }
    if (!it.uc && it.preco <= 0) precoZero.push(it);
    if (!it.uc && it.preco > 0 && it.custo > 0 && it.preco <= it.custo) {
      precoCusto.push({ ...it, margem: (it.preco - it.custo) / it.preco * 100,
        perda_un: it.custo - it.preco });
    }
  }
  precoZero.sort((a, b) => b.valor_estoque - a.valor_estoque);
  precoCusto.sort((a, b) => a.margem - b.margem);
  compra.sort((a, b) => b.media - a.media); // alto giro
  rupturaTransf.sort((a, b) => b.media - a.media); // alto giro

  const porLoja = LOJAS.map(([id, nome]) => {
    const daLojaItens = itens.filter((i) => i.loja_id === id);
    const giro = daLojaItens.filter((i) => !i.excl_giro && i.media > 0
      && i.cobertura != null);
    return {
      id, nome,
      produtos: new Set(daLojaItens.map((i) => i.produto_id)).size,
      valor_estoque: daLojaItens.reduce((s2, i) => s2 + i.valor_estoque, 0),
      excesso_valor: giro.filter((i) => i.cobertura > 45)
        .reduce((s2, i) => s2 + (i.estoque - i.media * 45) * i.custo, 0),
      rupturas: giro.filter((i) => i.cobertura < 5).length,
      compra_valor: compra.filter((i) => i.loja_id === id)
        .reduce((s2, i) => s2 + i.valor_compra, 0),
      estoque_negativo: daLojaItens.filter((i) => i.estoque < 0).length,
    };
  });
  return {
    itens, transferencias, precoZero, precoCusto, compra, rupturaTransf, porLoja, topVendas,
    kpis: {
      produtos: new Set(itens.map((i) => i.produto_id)).size,
      vinculos: itens.length,
      valor_estoque: itens.reduce((s, i) => s + i.valor_estoque, 0),
      estoque_un: itens.reduce((s, i) => s + Math.max(i.estoque, 0), 0),
      excessoItens, excessoValor, rupturaItens,
      compraItens: compra.length,
      compraValor: compra.reduce((s, i) => s + i.valor_compra, 0),
      transfItens: transferencias.length,
      transfValor: transferencias.reduce((s, t) => s + t.valor, 0),
    },
  };
}

const CSS = `
.dash{--ink:#0f172a;--mut:#64748b;--line:#e2e8f0;--track:#e8edf5;color:var(--ink)}
.dash .grid{display:grid;gap:14px}
.dash .kpis{grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:16px}
.dash .card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;
  box-shadow:0 1px 3px rgba(15,23,42,.05)}
.dash .kpi .l{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em}
.dash .kpi .v{font-size:24px;font-weight:800;margin:6px 0 2px}
.dash .kpi .s{font-size:12px;color:var(--mut)}
.dash .kpi.hl{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0}
.dash .kpi.hl .l,.dash .kpi.hl .s{color:#dbeafe}
.dash .filtros{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.dash .filtros select{padding:8px 10px;border:1px solid var(--line);border-radius:8px}
.dash .abas{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.dash .aba{border:1px solid var(--line);background:#fff;border-radius:999px;
  padding:8px 14px;cursor:pointer;font-weight:600;color:var(--mut)}
.dash .aba.ativa{background:#2563eb;color:#fff;border-color:#2563eb}
.dash .aba .n{background:rgba(15,23,42,.08);border-radius:999px;padding:1px 8px;
  margin-left:6px;font-size:12px}
.dash .aba.ativa .n{background:rgba(255,255,255,.25)}
.dash table{width:100%;border-collapse:collapse;font-size:13px}
.dash th{text-align:left;color:var(--mut);font-size:11px;text-transform:uppercase;
  letter-spacing:.04em;padding:8px;border-bottom:2px solid var(--line)}
.dash td{padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
.dash td.r,.dash th.r{text-align:right}
.dash .sku{font-weight:700;white-space:nowrap}
.dash .mut{color:var(--mut);font-size:12px}
.dash .neg{color:#dc2626;font-weight:700}
.dash .pos{color:#059669;font-weight:700}
.dash .rolagem{overflow-x:auto}
.dash .graficos{grid-template-columns:minmax(280px,1fr) 2fr;margin-bottom:16px}
@media(max-width:900px){.dash .graficos{grid-template-columns:1fr}}
.dash .card h3{margin:0 0 12px;font-size:16px}
.dash .donut{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.dash .legend{display:grid;gap:8px;font-size:13px;flex:1;min-width:160px}
.dash .legend div{display:flex;align-items:center;gap:8px}
.dash .legend i{width:12px;height:12px;border-radius:3px;display:inline-block}
.dash .legend b{margin-left:auto}
.dash .barra{height:8px;background:var(--track);border-radius:99px;min-width:70px}
.dash .barra i{display:block;height:100%;border-radius:99px;
  background:linear-gradient(90deg,#2563eb,#7c3aed)}
.dash tfoot td{font-weight:800;border-top:2px solid var(--line)}
.dash .metodologia{color:var(--mut);font-size:12px;margin-top:14px;line-height:1.6}
.dash .topo{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.dash .btn{border:1px solid var(--line);background:#fff;border-radius:8px;padding:7px 12px;cursor:pointer;font-weight:600;color:#1d4ed8;margin-left:6px}
.dash .btn:hover{background:#eff6ff}
.dash .g2{grid-template-columns:repeat(auto-fit,minmax(360px,1fr));margin-bottom:16px}
.dash .ins{background:linear-gradient(135deg,#eff6ff,#f5f3ff);border-color:#c7d2fe;margin-bottom:16px}
.dash .ins ul{margin:0;padding-left:18px;line-height:1.75;font-size:13.5px}
.dash .hbr{display:grid;grid-template-columns:minmax(110px,170px) 1fr minmax(120px,auto);gap:10px;align-items:center;margin:7px 0;font-size:12.5px}
.dash .hbr .rot{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dash .hbr .tr{height:16px;background:var(--track);border-radius:6px;overflow:hidden;display:flex}
.dash .hbr .tr i{display:block;height:100%}
.dash .hbr .tr i b{display:block;height:100%;background:#f59e0b}
.dash .hbr .val{text-align:right;color:var(--mut);font-size:12px}
.dash .leg{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--mut);margin-bottom:6px}
.dash .leg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px}
.dash .rup-topo{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap}
.dash .rup-topo h2{margin:0;font-size:20px}
.dash .rup-acoes{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.dash .rup-lojas{display:flex;gap:4px;border-bottom:2px solid #d7e1ee;margin-bottom:10px;flex-wrap:wrap}
.dash .rup-loja{background:transparent;border:0;border-bottom:3px solid transparent;padding:10px 18px;font-size:15px;font-weight:600;color:#5b6b80;cursor:pointer}
.dash .rup-loja:hover{color:#2563eb}
.dash .rup-loja.ativa{color:#2563eb;border-bottom-color:#2563eb}
.dash .rup-pilulas{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 14px}
.dash .rup-pilula{border:1px solid var(--line);background:#fff;border-radius:8px;padding:5px 10px;font-size:.85rem;cursor:pointer;font-weight:600}
.dash .rup-pilula-on{background:#2563eb;color:#fff;border-color:#2563eb}
.dash .rup-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-bottom:14px}
.dash .rup-kpi{background:#f4f8fd;border:1px solid var(--line);border-left:4px solid #2563eb;border-radius:10px;padding:10px 14px}
.dash .rup-kpi-r{border-left-color:#dc2626}
.dash .rup-kpi span{display:block;font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.3px}
.dash .rup-kpi b{font-size:22px;color:#0b2a4a}
.dash .rup-filtros{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.dash .rup-campo{display:flex;flex-direction:column;gap:5px;margin-bottom:12px}
.dash .rup-campo>span{font-size:.82rem;color:var(--mut);font-weight:600}
.dash .rup-campo input,.dash .rup-campo select{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px}
.dash .rup-rolagem{max-height:65vh;overflow:auto}
.dash .rup-rolagem thead th{position:sticky;top:0;z-index:1;background:#fff}
.dash .rup-ok{color:#059669;font-weight:600}
.dash .rup-zero{color:#d97706;font-weight:700}
.dash .rup-neg{color:#dc2626;font-weight:700}
.dash .rup-nc{color:#94a3b8;font-size:12px}
.dash .badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap}
.dash .badge-vermelho{background:#fbe3e1;color:#b91c1c}
.dash .badge-amarelo{background:#fdf3d3;color:#8a6a00}
.dash .badge-verde{background:#dff3e7;color:#047857}
.dash .foto img{width:52px;height:52px;object-fit:contain;border:1px solid var(--line);border-radius:8px;background:#fff}
.dash .curva-encarte th{white-space:nowrap}.dash .curva-encarte td{vertical-align:middle}
`;

const pct = (a, b) => (b > 0 ? `${nu((a / b) * 100, 1)}%` : '—');
const FAIXAS = [['Ruptura < 5 d', '#dc2626'], ['5–15 d', '#16a34a'], ['15–30 d', '#22c55e'],
  ['30–45 d', '#84cc16'], ['45–90 d', '#f59e0b'], ['90–180 d', '#ea580c'],
  ['> 180 d', '#b91c1c'], ['Sem giro / fora do giro', '#64748b']];
function extras(A) {
  const faixas = FAIXAS.map(([nome, cor]) => ({ nome, cor, valor: 0, itens: 0 }));
  const comp = A.porLoja.map(() => ({ ruptura: 0, saudavel: 0, excesso: 0, semgiro: 0 }));
  const ix = new Map(A.porLoja.map((l, n) => [l.id, n]));
  const cats = new Map();
  let cmv = 0, valGiro = 0, itensGiro = 0;
  const ord = [];
  for (const i of A.itens) {
    const giro = !i.excl_giro && i.media > 0 && i.cobertura != null;
    if (giro) itensGiro += 1;
    if (i.valor_estoque <= 0) continue;
    ord.push(i);
    let f = 7;
    if (giro) {
      const c = i.cobertura;
      f = c < 5 ? 0 : c < 15 ? 1 : c < 30 ? 2 : c < 45 ? 3 : c < 90 ? 4 : c < 180 ? 5 : 6;
      cmv += i.media * i.custo; valGiro += i.valor_estoque;
    }
    faixas[f].valor += i.valor_estoque; faixas[f].itens += 1;
    const cp = comp[ix.get(i.loja_id)];
    if (cp) cp[f === 0 ? 'ruptura' : f <= 3 ? 'saudavel' : f <= 6 ? 'excesso' : 'semgiro'] += i.valor_estoque;
    const ct = cats.get(i.categoria) || { nome: i.categoria, valor: 0, excesso: 0 };
    ct.valor += i.valor_estoque;
    if (f >= 4 && f <= 6) ct.excesso += Math.max(i.estoque - i.media * 45, 0) * i.custo;
    cats.set(i.categoria, ct);
  }
  ord.sort((a, b) => b.valor_estoque - a.valor_estoque);
  const total = ord.reduce((s2, i) => s2 + i.valor_estoque, 0) || 1;
  const abc = [{ n: 'A', itens: 0, valor: 0 }, { n: 'B', itens: 0, valor: 0 }, { n: 'C', itens: 0, valor: 0 }];
  let ac = 0;
  for (const i of ord) {
    const c = ac / total < 0.8 ? 0 : ac / total < 0.95 ? 1 : 2;
    abc[c].itens += 1; abc[c].valor += i.valor_estoque; ac += i.valor_estoque;
  }
  const catsTodas = [...cats.values()];
  return { faixas, comp, abc, total, itensGiro, nOrd: ord.length, cmv, catsTodas,
    cats: [...catsTodas].sort((a, b) => b.valor - a.valor).slice(0, 10),
    cobMedia: cmv > 0 ? valGiro / cmv : null };
}
const hbr = (rot, trilho, val) => `<div class="hbr"><span class="rot" title="${ui.esc(rot)}">${ui.esc(rot)}</span>
  <div class="tr">${trilho}</div><span class="val">${val}</span></div>`;

function tabela(cabecalhos, linhas) {
  if (!linhas.length) return '<p class="mut">Nenhum item nesta lista.</p>';
  return `<div class="rolagem"><table><thead><tr>${cabecalhos.map((c) =>
    `<th class="${c.r ? 'r' : ''}">${ui.esc(c.t)}</th>`).join('')}</tr></thead>
    <tbody>${linhas.join('')}</tbody></table></div>`;
}
const tdProduto = (i) => `<td><span class="sku">${ui.esc(i.sku)}</span><br>
  ${ui.esc(i.descricao)}<br><span class="mut">${ui.esc(i.categoria)}</span></td>`;

// Carga em segundo plano: comeca uma vez, continua mesmo se o usuario
// trocar de menu, e o resultado fica guardado para voltar ao Dashboard
// sem carregar de novo.
let cargaDashboard = null;
let carregadoEm = null;
export function recarregar() { cargaDashboard = null; progressoDashboard = ''; }
let progressoDashboard = '';
const ouvintesProgresso = new Set();
function avisarProgresso(texto) {
  progressoDashboard = texto;
  for (const fn of ouvintesProgresso) fn(texto);
}
export function preCarregar() {
  if (cargaDashboard) return cargaDashboard;
  cargaDashboard = (async () => {
    const ppe = await buscarTudo('produto_por_estabelecimento',
      'id,loja_id,produto_id,estoque,preco_online,custo_reposicao,custo_ultima_compra,custo_ultima_entrada',
      null, (n) => avisarProgresso(`estoque ${nu(n)} registros`), 2);
    const produtos = await buscarTudo('produtos', 'id,sku,ean,descricao,unidade,categoria_id',
      (q) => q.eq('ativo', true),
      (n) => avisarProgresso(`produtos ${nu(n)} registros`), 2);
    const categorias = await buscarTudo('arm_categorias', 'id,descricao', null, null, 1);
    const vendas = await buscarTudo('produto_vendas_mensais',
      'id,loja_id,produto_id,quantidade,valor_venda,mes',
      (q) => q.eq('ano', 2026).in('mes', [9, 10, 11]),
      (n) => avisarProgresso(`vendas set–nov ${nu(n)} registros`), 2);
    const lerHolding = async (tabela) => {
      try {
        const linhas = [];
        for (let de = 0; ; de += 1000) {
          const { data, error } = await sb.from(tabela)
            .select('posicao,sku,descricao,categoria,quantidade,valor_venda,participacao_pct')
            .order('posicao').range(de, de + 999);
          if (error || !data || !data.length) break;
          linhas.push(...data);
          if (data.length < 1000) break;
        }
        return linhas.length ? linhas : null;
      } catch { return null; }
    };
    const holdingGeral = await lerHolding('curva_a_holding_geral');
    const holdingPerfumaria = await lerHolding('curva_a_holding_perfumaria');
    // Fotos só dos SKUs da Curva A (modelo Encarte), em lotes de 200.
    const imagens = new Map();
    try {
      const porSku = new Map(produtos.map((x) => [String(x.sku), x.id]));
      const ids = [...new Set([...(holdingGeral || []), ...(holdingPerfumaria || [])]
        .map((i) => porSku.get(String(i.sku))).filter(Boolean))];
      const lotes = [];
      for (let i = 0; i < ids.length; i += 200) lotes.push(ids.slice(i, i + 200));
      const fotos = await Promise.all(lotes.map((lote) => sb.from('produto_imagens')
        .select('produto_id,url,ordem').in('produto_id', lote).order('ordem')));
      for (const { data } of fotos) for (const f of data || []) {
        if (f.url && !imagens.has(f.produto_id)) imagens.set(f.produto_id, f.url);
      }
    } catch { /* sem foto, mostra — */ }
    carregadoEm = new Date();
    return { ppe, produtos, categorias, vendas, holdingGeral, holdingPerfumaria, imagens };
  })();
  cargaDashboard.catch(() => { cargaDashboard = null; });
  return cargaDashboard;
}

export async function render(raiz, ctx) {
  ctx.setTitulo('Dashboard');
  const carregando = (texto) => {
    if (ctx.ativo && !ctx.ativo()) return;
    raiz.innerHTML = `<div class="carregando">Carregando dados do dashboard… ${texto}</div>`;
  };
  carregando(progressoDashboard);
  ouvintesProgresso.add(carregando);
  let ppe, produtos, categorias, vendas, holdingGeral, holdingPerfumaria, imagens;
  try {
    ({ ppe, produtos, categorias, vendas, holdingGeral, holdingPerfumaria, imagens } = await preCarregar());
  } catch (e) {
    if (ctx.ativo && !ctx.ativo()) return;
    // Sem isto, uma falha de consulta deixava a tela em "Carregando…"
    // para sempre, sem dizer o motivo.
    raiz.innerHTML = `<div class="carregando">Não foi possível carregar os
      dados do dashboard: ${ui.esc(e.message || e)}<br><br>
      <button type="button" id="dash-tentar">Tentar novamente</button></div>`;
    raiz.querySelector('#dash-tentar')
      .addEventListener('click', () => render(raiz, ctx));
    return;
  } finally {
    ouvintesProgresso.delete(carregando);
  }
  if (ctx.ativo && !ctx.ativo()) return;
  const A = analisar(ppe, produtos, categorias, vendas);
  const k = A.kpis;
  const X = extras(A);
  let lojaFiltro = '';
  let categoriaFiltro = '';
  let aba = 'resumo';
  let curvaAtual = null;

  const ABAS = [
    ['resumo', 'Resumo'],
    ['curva-holding-geral', 'Curva A da Holding Geral'],
    ['curva-holding-perfumaria', 'Curva A da Holding Perfumaria'],
    ['preco-zero', 'Preço de Venda = 0'],
    ['preco-custo', 'Preço de Venda <= Preço de Custo'],
    ['excesso-transf', 'Top 20 Excessos para Transferir'],
    ['ruptura-transf', 'Top 20 Rupturas para Transferir'],
    ['ruptura-compra', 'Top 20 Rupturas para Comprar'],
    ['top-vendas', 'TOP 30 Vendas'],
  ];
  const daLoja = (i) => (!lojaFiltro || i.loja_id === lojaFiltro)
    && (!categoriaFiltro || i.categoria === categoriaFiltro);
  const categoriasLista = [...new Set(A.itens.map((i) => i.categoria))].sort();
  const infoSku = new Map();
  for (const p of produtos) infoSku.set(String(p.sku), { produto_id: p.id, ean: p.ean || '', unidade: p.unidade || '', precos: [] });
  for (const i of A.itens) {
    const info = infoSku.get(i.sku);
    if (info && i.preco > 0) info.precos.push(i.preco);
  }
  for (const info of infoSku.values()) {
    const cont = new Map();
    for (const v of info.precos) cont.set(v, (cont.get(v) || 0) + 1);
    info.preco = [...cont.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 0;
    delete info.precos;
  }
  const enriquecer = (i) => ({ ...i, ...(infoSku.get(String(i.sku)) || {}) });
  const curvaHolding = (categoria) => {
    const tabela = categoria ? holdingPerfumaria : holdingGeral;
    if (tabela && tabela.length) {
      const total = tabela.reduce((s2, i) => s2 + num(i.valor_venda), 0) / 0.8;
      return tabela.map((i) => enriquecer({ sku: String(i.sku), descricao: i.descricao || '',
        categoria: i.categoria || '', qtd: num(i.quantidade), valor: num(i.valor_venda),
        participacao_pct: num(i.participacao_pct), total_holding: total }));
    }
    const agg = new Map();
    for (const t of A.topVendas) {
      if (categoria && t.categoria !== categoria) continue;
      if (!agg.has(t.produto_id)) agg.set(t.produto_id, { ...t, qtd: 0, valor: 0 });
      const a2 = agg.get(t.produto_id); a2.qtd += t.qtd; a2.valor += t.valor;
    }
    const ord = [...agg.values()].filter((i) => i.valor > 0).sort((x, y) => y.valor - x.valor);
    const total = ord.reduce((s2, i) => s2 + i.valor, 0);
    const saida = []; let acum = 0;
    for (const i of ord) {
      acum += i.valor;
      saida.push(enriquecer({ ...i, participacao_pct: total ? i.valor / total * 100 : 0, total_holding: total }));
      if (acum >= total * 0.8) break;
    }
    return saida;
  };
  const listas = () => ({
    'preco-zero': A.precoZero.filter(daLoja),
    'preco-custo': A.precoCusto.filter(daLoja),
    'excesso-transf': A.transferencias
      .filter((t) => (!lojaFiltro || t.origem_id === lojaFiltro)
        && (!categoriaFiltro || t.categoria === categoriaFiltro)).slice(0, 20),
    'ruptura-transf': A.rupturaTransf.filter(daLoja).slice(0, 20),
    'ruptura-compra': A.compra.filter(daLoja).slice(0, 20),
    'top-vendas': (() => {
      const agg = new Map();
      for (const t of A.topVendas.filter(daLoja)) {
        if (!agg.has(t.produto_id)) agg.set(t.produto_id, { ...t, qtd: 0, valor: 0 });
        const a2 = agg.get(t.produto_id);
        a2.qtd += t.qtd; a2.valor += t.valor;
      }
      return [...agg.values()].sort((x, y) => y.valor - x.valor).slice(0, 30);
    })(),
    'resumo': [],
    'curva-holding-geral': curvaHolding(''),
    'curva-holding-perfumaria': curvaHolding('PERFUMARIA'),
  });


  // ---- Abas Top 20 no modelo "Maiores QTD's Rupturas" (Pedido de Transferência) ----
  const CURTO = ['LOJA 01', 'LOJA 02', 'LOJA 03', 'LOJA 04'];
  const LOJAS_UP = ['LOJA 01 - JERUSALEM', 'LOJA 02 - SANTANA', 'LOJA 03 - FLUMINENSE', 'LOJA 04 - ARACAPÉ'];
  const IDX_LOJA = Object.fromEntries(LOJAS.map(([id], i) => [id, i]));
  const estoque4 = new Map();
  for (const i of A.itens) {
    if (!estoque4.has(i.produto_id)) estoque4.set(i.produto_id, [null, null, null, null]);
    estoque4.get(i.produto_id)[IDX_LOJA[i.loja_id]] = i.estoque;
  }
  const e4 = (pid) => estoque4.get(pid) || [null, null, null, null];
  const RUP_CFG = {
    'excesso-transf': {
      titulo: 'Top 20 Excessos para Transferir',
      intro: 'Top 20 excessos de maiores valores (cobertura > 45 dias) na loja de origem que podem sair para cobrir ruptura (cobertura < 5 dias) na loja comparada.',
      rotuloQtd: 'Qtd transferir', prefixo: 'top20-excessos-transferir',
    },
    'ruptura-transf': {
      titulo: 'Top 20 Rupturas para Transferir',
      intro: 'Top 20 rupturas de alto giro (cobertura < 5 dias, maior venda média diária primeiro) na loja comparada que podem ser resolvidas com transferência da loja de origem, sem comprar.',
      rotuloQtd: 'Qtd transferir', prefixo: 'top20-rupturas-transferir',
    },
    'ruptura-compra': {
      titulo: 'Top 20 Rupturas para Comprar',
      intro: 'Top 20 rupturas de alto giro (cobertura < 5 dias, maior venda média diária primeiro) na loja de origem sem transferência suficiente: compra sugerida até 5 dias de cobertura. A loja comparada mostra o estoque dela para conferência.',
      rotuloQtd: 'Qtd comprar', prefixo: 'top20-rupturas-comprar',
    },
  };
  const rupEstado = {
    'excesso-transf': { x: 0, y: 1, busca: '', cat: '' },
    'ruptura-transf': { x: 0, y: 1, busca: '', cat: '' },
    'ruptura-compra': { x: 0, y: 1, busca: '', cat: '' },
  };
  const situacaoDe = (estoque) => (estoque < 0
    ? ['Negativo', 'badge-vermelho'] : estoque === 0
      ? ['Zerado', 'badge-amarelo'] : ['Ruptura', 'badge-amarelo']);
  const celulaEstoque = (v) => {
    if (v === null || v === undefined) return '<span class="rup-nc">não cadastrado</span>';
    if (v < 0) return `<span class="rup-neg">${nu(v, 3)}</span>`;
    if (v === 0) return '<span class="rup-zero">0</span>';
    return `<span class="rup-ok">${nu(v, 3)}</span>`;
  };
  function linhasRup(id, x, y) {
    if (id === 'excesso-transf') {
      return A.transferencias
        .filter((t) => IDX_LOJA[t.origem_id] === x && IDX_LOJA[t.destino_id] === y)
        .slice(0, 20)
        .map((t) => ({ sku: t.sku, desc: t.descricao, cat: t.categoria, e: e4(t.produto_id),
          qtd: t.qtd, custo: t.custo, valor: t.valor, estoqueRef: t.estoque_destino }));
    }
    if (id === 'ruptura-transf') {
      return A.rupturaTransf
        .filter((i) => IDX_LOJA[i.loja_id] === y
          && i.origens.some((o) => IDX_LOJA[o.origem_id] === x))
        .slice(0, 20)
        .map((i) => {
          const qtd = i.origens.filter((o) => IDX_LOJA[o.origem_id] === x)
            .reduce((s2, o) => s2 + o.qtd, 0);
          return { sku: i.sku, desc: i.descricao, cat: i.categoria, e: e4(i.produto_id),
            qtd, custo: i.custo, valor: qtd * i.custo, estoqueRef: i.estoque };
        });
    }
    return A.compra.filter((i) => IDX_LOJA[i.loja_id] === x).slice(0, 20)
      .map((i) => ({ sku: i.sku, desc: i.descricao, cat: i.categoria, e: e4(i.produto_id),
        qtd: i.qtd_sugerida, custo: i.custo, valor: i.valor_compra, estoqueRef: i.estoque }));
  }
  function esqueletoRup(id) {
    const cfg = RUP_CFG[id];
    const quando = carregadoEm
      ? carregadoEm.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }) : '—';
    return `<div class="rup-topo"><h2>${ui.esc(cfg.titulo)}</h2>
        <div class="rup-acoes"><span class="mut" id="rup-status">Atualizado em ${quando}</span>
          <button type="button" class="btn" id="rup-atualizar">Atualizar agora</button>
          <button type="button" class="btn" id="rup-externo">Gerar Externo</button></div></div>
      <p class="mut">${ui.esc(cfg.intro)} Não considera HORTIFRUTI, SKUs 100255/100104 e descrição começando com TX.</p>
      <div class="rup-lojas" id="rup-lojas"></div>
      <div class="rup-pilulas" id="rup-comp"></div>
      <div class="rup-kpis" id="rup-kpis"></div>
      <div class="rup-filtros">
        <label class="rup-campo"><span>Buscar</span>
          <input type="search" id="rup-busca" placeholder="Código ou descrição" autocomplete="off"></label>
        <label class="rup-campo"><span>Categoria</span>
          <select id="rup-cat"><option value="">Todas</option></select></label>
        <div class="rup-campo"><span>&nbsp;</span>
          <button type="button" class="btn" id="rup-csv" style="margin:0;align-self:flex-start">Exportar CSV</button></div>
      </div>
      <div class="rolagem rup-rolagem"><table>
        <thead id="rup-thead"></thead><tbody id="rup-tbody"></tbody></table></div>
      <p class="mut" style="margin-top:10px">Ruptura = cobertura menor que 5 dias (estoque ÷ venda média diária set–nov/2026).
        Estoque negativo indica divergência a conferir.</p>`;
  }
  function montarRup(id) {
    const cfg = RUP_CFG[id];
    const st = rupEstado[id];
    const q = (sel) => raiz.querySelector(sel);
    if (!q('#rup-lojas')) return;
    const destinos = (x) => [0, 1, 2, 3].filter((i) => i !== x);
    const atual = () => linhasRup(id, st.x, st.y);
    const filtrada = () => {
      const termo = st.busca.trim().toLowerCase();
      return atual().map((p, i) => ({ p, rk: i + 1 }))
        .filter(({ p }) => (!st.cat || p.cat === st.cat)
          && (!termo || p.sku.toLowerCase().includes(termo)
            || p.desc.toLowerCase().includes(termo)));
    };
    function desenharTabela() {
      const outros = destinos(st.x).filter((i) => i !== st.y);
      q('#rup-tbody').innerHTML = filtrada().map(({ p, rk }) => {
        const [sit, classe] = situacaoDe(p.estoqueRef);
        return `<tr><td>${rk}</td><td>${ui.esc(p.sku)}</td><td>${ui.esc(p.desc)}</td>
          <td>${ui.esc(p.cat)}</td>
          <td class="r"><strong>${p.e[st.x] == null ? '<span class="rup-nc">não cadastrado</span>' : nu(p.e[st.x], 3)}</strong></td>
          <td class="r">${celulaEstoque(p.e[st.y])}</td>
          <td><span class="badge ${classe}">${sit}</span></td>
          <td class="r">${nu(p.qtd, 3)}</td><td class="r">${brl(p.custo)}</td>
          <td class="r">${brl(p.valor)}</td>
          <td class="r">${celulaEstoque(p.e[outros[0]])}</td>
          <td class="r">${celulaEstoque(p.e[outros[1]])}</td></tr>`;
      }).join('') || '<tr><td colspan="12">Nenhum produto encontrado.</td></tr>';
    }
    function desenharRup(redefinirFiltros) {
      q('#rup-lojas').innerHTML = LOJAS_UP.map((n, i) =>
        `<button type="button" class="rup-loja ${i === st.x ? 'ativa' : ''}" data-x="${i}">${n}</button>`).join('');
      q('#rup-comp').innerHTML = destinos(st.x).map((y) =>
        `<button type="button" class="rup-pilula ${y === st.y ? 'rup-pilula-on' : ''}" data-y="${y}">${CURTO[st.x]} x ${CURTO[y]}</button>`).join('');
      const L = atual();
      const compra = id === 'ruptura-compra';
      const totalX = L.reduce((s2, p) => s2 + (p.e[st.x] || 0), 0);
      const neg = L.filter((p) => p.estoqueRef < 0).length;
      q('#rup-kpis').innerHTML = `
        <div class="rup-kpi"><span>Produtos no ranking</span><b>${L.length}</b></div>
        <div class="rup-kpi"><span>Estoque total em ${CURTO[st.x]}</span><b>${nu(totalX, 3)}</b></div>
        <div class="rup-kpi rup-kpi-r"><span>Em ruptura em ${CURTO[compra ? st.x : st.y]}</span><b>${L.length}</b></div>
        <div class="rup-kpi rup-kpi-r"><span>Negativos em ${CURTO[compra ? st.x : st.y]}</span><b>${neg}</b></div>`;
      const sel = q('#rup-cat');
      const cats = [...new Set(L.map((p) => p.cat))].sort();
      sel.innerHTML = '<option value="">Todas</option>'
        + cats.map((c) => `<option value="${ui.esc(c)}">${ui.esc(c || 'SEM CATEGORIA')}</option>`).join('');
      if (redefinirFiltros) { st.busca = ''; st.cat = ''; q('#rup-busca').value = ''; }
      sel.value = cats.includes(st.cat) ? st.cat : '';
      const outros = destinos(st.x).filter((i) => i !== st.y);
      q('#rup-thead').innerHTML = `<tr><th>#</th><th>Código</th><th>Descrição</th><th>Categoria</th>
        <th class="r">Estoque ${CURTO[st.x]}</th><th class="r">Estoque ${CURTO[st.y]}</th><th>Situação</th>
        <th class="r">${cfg.rotuloQtd}</th><th class="r">Custo</th><th class="r">Valor</th>
        <th class="r">${CURTO[outros[0]]}</th><th class="r">${CURTO[outros[1]]}</th></tr>`;
      desenharTabela();
    }
    q('#rup-lojas').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-x]');
      if (!b) return;
      st.x = Number(b.dataset.x);
      st.y = destinos(st.x)[0];
      desenharRup(true);
    });
    q('#rup-comp').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-y]');
      if (!b) return;
      st.y = Number(b.dataset.y);
      desenharRup(true);
    });
    q('#rup-busca').addEventListener('input', (ev) => { st.busca = ev.target.value; desenharTabela(); });
    q('#rup-cat').addEventListener('change', (ev) => { st.cat = ev.target.value; desenharTabela(); });
    q('#rup-atualizar').addEventListener('click', () => { recarregar(); render(raiz, ctx); });
    q('#rup-csv').addEventListener('click', () => {
      const cab = ['Rank', 'Codigo', 'Descricao', 'Categoria', `Estoque ${CURTO[st.x]}`,
        `Estoque ${CURTO[st.y]}`, 'Situacao', cfg.rotuloQtd, 'Custo', 'Valor'];
      const dados = filtrada().map(({ p, rk }) => [rk, p.sku, p.desc, p.cat, p.e[st.x], p.e[st.y],
        situacaoDe(p.estoqueRef)[0], p.qtd, p.custo, p.valor]);
      const csv = [cab, ...dados].map((l) => l.map((c) =>
        `"${String(c ?? '').replace(/"/g, '""').replace(/^(-?\d+)\.(\d+)$/, '$1,$2')}"`).join(';')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
      a.download = `${cfg.prefixo}_${CURTO[st.x]}_x_${CURTO[st.y]}.csv`.replace(/ /g, '');
      a.click();
      URL.revokeObjectURL(a.href);
    });
    q('#rup-externo').addEventListener('click', async () => {
      const botao = q('#rup-externo');
      const status = q('#rup-status');
      const abaExt = window.open('about:blank', '_blank');
      if (abaExt) abaExt.document.write('<p style="font-family:system-ui;padding:24px">Gerando relatório externo…</p>');
      botao.disabled = true;
      try {
        status.textContent = 'Publicando no GitHub…';
        const outros = destinos(st.x).filter((i) => i !== st.y);
        const linhasHtml = filtrada().map(({ p, rk }) => `<tr><td>${rk}</td><td>${ui.esc(p.sku)}</td>
          <td>${ui.esc(p.desc)}</td><td>${ui.esc(p.cat)}</td>
          <td class="n">${p.e[st.x] == null ? 'não cadastrado' : nu(p.e[st.x], 3)}</td>
          <td class="n">${p.e[st.y] == null ? 'não cadastrado' : nu(p.e[st.y], 3)}</td>
          <td>${situacaoDe(p.estoqueRef)[0]}</td><td class="n">${nu(p.qtd, 3)}</td>
          <td class="n">${brl(p.custo)}</td><td class="n">${brl(p.valor)}</td>
          <td class="n">${p.e[outros[0]] == null ? 'não cadastrado' : nu(p.e[outros[0]], 3)}</td>
          <td class="n">${p.e[outros[1]] == null ? 'não cadastrado' : nu(p.e[outros[1]], 3)}</td></tr>`).join('');
        const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <title>${ui.esc(cfg.titulo)} — ${CURTO[st.x]} x ${CURTO[st.y]}</title>
          <style>body{font-family:system-ui;margin:24px;color:#0f172a}table{width:100%;border-collapse:collapse;font-size:13px}
          th,td{padding:8px;border-bottom:1px solid #e2e8f0;text-align:left}th{text-transform:uppercase;font-size:11px;color:#64748b}
          .n{text-align:right}.sub{color:#64748b}</style></head><body>
          <h2>${ui.esc(cfg.titulo)} — ${CURTO[st.x]} x ${CURTO[st.y]}</h2>
          <p class="sub">${ui.esc(cfg.intro)} Gerado em ${new Date().toLocaleString('pt-BR')}.</p>
          <table><thead><tr><th>#</th><th>Código</th><th>Descrição</th><th>Categoria</th>
          <th class="n">Estoque ${CURTO[st.x]}</th><th class="n">Estoque ${CURTO[st.y]}</th><th>Situação</th>
          <th class="n">${cfg.rotuloQtd}</th><th class="n">Custo</th><th class="n">Valor</th>
          <th class="n">${CURTO[outros[0]]}</th><th class="n">${CURTO[outros[1]]}</th></tr></thead>
          <tbody>${linhasHtml}</tbody></table></body></html>`;
        const { data, error } = await sb.from('config_publicacao')
          .select('github_token').eq('id', 1).maybeSingle();
        if (error || !data || !data.github_token) {
          throw new Error('Sem permissão ou token de publicação não configurado.');
        }
        const d = new Date();
        const dois = (n) => String(n).padStart(2, '0');
        const nome = `${cfg.prefixo}-${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}-${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}.html`;
        const bytes = new TextEncoder().encode(html);
        let binario = '';
        for (let i = 0; i < bytes.length; i += 8192) {
          binario += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        }
        const resp = await fetch(`https://api.github.com/repos/jmarysystems/temporario/contents/${nome}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${data.github_token}`,
            Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `Relatório ${nome}`, content: btoa(binario) }),
        });
        if (!resp.ok) {
          const erroGit = await resp.json().catch(() => ({}));
          throw new Error(erroGit.message || `GitHub ${resp.status}`);
        }
        const url = `https://www.jmarysystems.com.br/temporario/${nome}`;
        status.textContent = 'Aguardando o link ficar disponível…';
        const limite = Date.now() + 180000;
        let ok = false;
        while (Date.now() < limite && !ok) {
          try { ok = (await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' })).ok; } catch (e) { /* publicando */ }
          if (!ok) await new Promise((r) => { setTimeout(r, 5000); });
        }
        if (abaExt) abaExt.location.href = url;
        status.textContent = ok ? `Relatório externo gerado: ${url}`
          : `Publicado, mas o link ainda está atualizando: ${url}`;
      } catch (erro) {
        if (abaExt) abaExt.close();
        status.textContent = `Não foi possível gerar o externo: ${erro.message}`;
      } finally {
        botao.disabled = false;
      }
    });
    desenharRup(false);
  }

  function conteudoAba(L) {
    if (aba === 'preco-zero') {
      const lista = L['preco-zero'];
      return `<p class="mut">${nu(lista.length)} itens sem preço de venda (UC fora),
        ${brl(lista.reduce((s, i) => s + i.valor_estoque, 0))} em estoque a custo.</p>`
        + tabela(
          [{ t: 'SKU / Descrição' }, { t: 'Loja' }, { t: 'Estoque', r: 1 },
           { t: 'Custo', r: 1 }, { t: 'Valor em estoque', r: 1 },
           { t: 'Cobertura', r: 1 }],
          lista.slice(0, 200).map((i) => `<tr>${tdProduto(i)}<td>${ui.esc(i.loja)}</td>
            <td class="r">${nu(i.estoque, 3)}</td><td class="r">${brl(i.custo)}</td>
            <td class="r">${brl(i.valor_estoque)}</td>
            <td class="r">${cobFmt(i.cobertura)}</td></tr>`))
        + (lista.length > 200
          ? `<p class="mut">Mostrando os 200 maiores valores em estoque de ${nu(lista.length)} itens.</p>` : '');
    }
    if (aba === 'preco-custo') {
      const lista = L['preco-custo'];
      return `<p class="mut">${nu(lista.length)} itens vendendo no custo ou abaixo
        (UC fora).</p>` + tabela(
          [{ t: 'SKU / Descrição' }, { t: 'Loja' }, { t: 'Preço venda', r: 1 },
           { t: 'Custo', r: 1 }, { t: 'Margem', r: 1 }, { t: 'Estoque', r: 1 },
           { t: 'Cobertura', r: 1 }],
          lista.slice(0, 200).map((i) => `<tr>${tdProduto(i)}<td>${ui.esc(i.loja)}</td>
            <td class="r">${brl(i.preco)}</td><td class="r">${brl(i.custo)}</td>
            <td class="r neg">${nu(i.margem, 2)}%</td>
            <td class="r">${nu(i.estoque, 3)}</td>
            <td class="r">${cobFmt(i.cobertura)}</td></tr>`))
        + (lista.length > 200
          ? `<p class="mut">Mostrando os 200 piores de ${nu(lista.length)} itens.</p>` : '');
    }
    if (RUP_CFG[aba]) return esqueletoRup(aba);
    if (aba === 'curva-holding-geral' || aba === 'curva-holding-perfumaria') {
      const lista = L[aba];
      const perf = aba === 'curva-holding-perfumaria';
      const total = lista[0]?.total_holding || 0;
      const lojasEnc = [['LOJA 01','JERUSALEM'],['LOJA 02','SANTANA'],['LOJA 03','FLUMINENSE'],['LOJA 04','ARACAPÉ']];
      const estoquesDe = (i) => e4(i.produto_id);
      const estoqueFmt = (v) => {
        if (v == null) return '<span class="rup-nc">não cadastrado</span>';
        const cor = v < 0 ? '#c62828' : v > 0 ? '#00897b' : '#ef6c00';
        return `<span style="color:${cor};font-weight:700">${nu(v,2)}</span>`;
      };
      const totaisEst = [0,1,2,3].map((n) => lista.reduce((s2,i)=>s2+(estoquesDe(i)[n]||0),0));
      const totalEst = totaisEst.reduce((a,b)=>a+b,0);
      curvaAtual = { lista, perf, total, lojasEnc, totaisEst, totalEst };
      return `<div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
          <h3 style="margin:0">Curva A da Holding ${perf ? 'Perfumaria' : 'Geral'} — setembro a novembro de 2026</h3>
          <span style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="mut">${nu(lista.length)} de ${nu(lista.length)} produto(s)</span><button type="button" class="btn" id="curva-imprimir">Imprimir relatório</button><button type="button" class="btn" id="curva-exportar">Exportar Excel</button>${perf ? '' : '<button type="button" class="btn" id="curva-rupturas">Curva A Rupturas</button>'}</span>
        </div>
        <p class="mut">${nu(lista.length)} SKUs concentram 80% do valor de venda (${brl(lista.reduce((s2,i)=>s2+i.valor,0))} de ${brl(total)}), todas as lojas${perf ? ', só categoria PERFUMARIA' : ''}. Preço de Venda: preço on-line mais frequente nas lojas. Estoques atuais por loja.</p>
        <div class="rolagem rup-rolagem"><table class="curva-encarte">
          <thead>
            <tr><th rowspan="2">#</th><th rowspan="2">Foto</th><th rowspan="2">SKU</th><th rowspan="2">EAN</th>
            <th rowspan="2">Descrição</th><th rowspan="2">Un.</th><th rowspan="2" class="r">Preço de Venda</th>
            ${lojasEnc.map(([a,b])=>`<th class="r">${a}<br><span class="mut">${b}</span></th>`).join('')}
            <th rowspan="2" class="r">Total</th><th rowspan="2" class="r">Qtde Vendida</th>
            <th rowspan="2" class="r">% Participação</th><th rowspan="2" class="r">Venda</th></tr>
            <tr>${lojasEnc.map(()=>'<th class="r mut">ESTOQUE</th>').join('')}</tr>
          </thead>
          <tbody>${lista.map((i,n)=>{
            const est=estoquesDe(i); const tot=est.reduce((a,v)=>a+(v||0),0);
            const foto=imagens?.get(i.produto_id);
            return `<tr><td><b>${n+1}</b></td>
            <td class="foto">${foto?`<img src="${ui.esc(foto)}" alt="${ui.esc(i.descricao)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(document.createTextNode('—'))">`:'—'}</td>
            <td class="sku">${ui.esc(i.sku)}</td><td>${ui.esc(i.ean||'—')}</td>
            <td>${ui.esc(i.descricao)}<br><span class="mut">${ui.esc(i.categoria)}</span></td>
            <td>${ui.esc(i.unidade||'')}</td><td class="r">${i.preco?brl(i.preco):'—'}</td>
            ${est.map((v)=>`<td class="r">${estoqueFmt(v)}</td>`).join('')}
            <td class="r">${estoqueFmt(tot)}</td><td class="r">${nu(i.qtd,1)}</td>
            <td class="r">${nu(i.participacao_pct,2)}%</td><td class="r"><b>${brl(i.valor)}</b></td></tr>`;
          }).join('')}</tbody>
          <tfoot><tr><th colspan="7" class="r">Total (${nu(lista.length)} itens)</th>
            ${totaisEst.map((v)=>`<th class="r">${estoqueFmt(v)}</th>`).join('')}
            <th class="r">${estoqueFmt(totalEst)}</th><th class="r">${nu(lista.reduce((s2,i)=>s2+i.qtd,0),1)}</th>
            <th class="r">${nu(lista.reduce((s2,i)=>s2+i.participacao_pct,0),2)}%</th>
            <th class="r">${brl(lista.reduce((s2,i)=>s2+i.valor,0))}</th></tr></tfoot>
        </table></div></div>`;
    }
    if (aba === 'top-vendas') {
      const lista = L[aba];
      const ehCurva = false;
      const lojaNome = lojaFiltro
        ? (LOJAS.find(([id]) => id === lojaFiltro)?.[1] || '').toUpperCase()
        : 'TODAS AS LOJAS';
      const medalha = (n) => (n === 1 ? '#f5b301' : n === 2 ? '#9aa5b1' : n === 3 ? '#c05621' : '#6b7280');
      return `<div style="background:linear-gradient(180deg,#bfe3fb,#e8f6ff);border-radius:16px;padding:22px 18px">
        <div style="text-align:center">
          <div style="font-size:34px;font-weight:900;color:#0b2a4a;letter-spacing:.5px">${ehCurva ? 'CURVA A DE VENDAS' : 'TOP 30 DE VENDAS'}</div>
          <div style="display:inline-block;background:#0b3d91;color:#fff;font-weight:800;font-size:19px;
            padding:6px 34px;border-radius:999px;margin:6px 0">— ${ui.esc(lojaNome)} —</div>
          <div style="color:#0b3d91;font-weight:700;font-size:16px">SETEMBRO A NOVEMBRO DE 2026</div>
        </div>
        <div class="rolagem"><table style="width:100%;border-collapse:separate;border-spacing:0;margin-top:16px;
          background:#fff;border-radius:14px;overflow:hidden">
          <thead><tr style="background:#0b3d91;color:#fff">
            <th style="padding:10px;text-align:left">#</th><th style="padding:10px;text-align:left">PRODUTO</th>
            <th style="padding:10px">SEÇÃO</th><th style="padding:10px;text-align:right">QTDE</th>
            ${ehCurva ? '<th style="padding:10px;text-align:right">% ACUMULADO</th>' : ''}
            <th style="padding:10px;text-align:right">VENDA</th></tr></thead>
          <tbody>${lista.map((i, n) => `<tr style="background:${n % 2 ? '#dbeafe' : '#fff'}">
            <td style="padding:8px 10px"><span style="display:inline-block;min-width:26px;text-align:center;
              background:${medalha(n + 1)};color:#fff;font-weight:800;border-radius:999px;padding:2px 6px">${n + 1}</span></td>
            <td style="padding:8px 10px;font-weight:600">${ui.esc(i.sku)} - ${ui.esc(i.descricao)}</td>
            <td style="padding:8px 10px;text-align:center"><span style="background:#bfdbfe;color:#0b3d91;
              font-weight:700;border-radius:999px;padding:3px 14px;font-size:12px">${ui.esc(i.categoria)}</span></td>
            <td style="padding:8px 10px;text-align:right;font-weight:700">${nu(i.qtd, 1)}</td>
            ${ehCurva ? `<td style="padding:8px 10px;text-align:right">${nu(i.acum_pct, 1)}%</td>` : ''}
            <td style="padding:8px 10px;text-align:right;font-weight:800">R$ ${nu(i.valor, 2)}</td></tr>`).join('')}
          </tbody></table></div>
        <p class="mut" style="margin:12px 2px 0">${ehCurva
          ? `${nu(lista.length)} itens concentram 80% do valor de venda (${brl(lista.reduce((s2, i) => s2 + i.valor, 0))}). `
          : ''}Base: vendas set+out+nov/2026. Respeita os filtros de Loja e Categoria acima.</p>
      </div>`;
    }
    return '';
  }

  function graficos() {
    const CORES = ['#2563eb', '#7c3aed', '#0891b2', '#d97706'];
    const total = A.porLoja.reduce((s2, l) => s2 + l.valor_estoque, 0) || 1;
    let off = 0;
    const segs = A.porLoja.map((l, idx) => {
      const p = l.valor_estoque / total * 100;
      const seg = `<circle cx="21" cy="21" r="15.915" fill="none"
        stroke="${CORES[idx]}" stroke-width="6"
        stroke-dasharray="${Math.max(p - 0.4, 0.1)} ${100 - p + 0.4}"
        stroke-dashoffset="${25 - off}"><title>${ui.esc(l.nome)}:
        ${nu(p, 1)}%</title></circle>`;
      off += p;
      return seg;
    }).join('');
    const maxCompra = Math.max(...A.porLoja.map((l) => l.compra_valor), 1);
    const tot = (campo) => A.porLoja.reduce((s2, l) => s2 + l[campo], 0);
    return `<section class="grid graficos">
      <div class="card"><h3>Estoque a custo por loja</h3>
        <div class="donut">
          <svg width="200" height="200" viewBox="0 0 42 42" role="img">
            <circle cx="21" cy="21" r="15.915" fill="none"
              stroke="var(--track)" stroke-width="6"/>${segs}
            <text x="21" y="20.5" text-anchor="middle" font-size="3.2"
              font-weight="700" fill="var(--ink)">${brl(total)}</text>
            <text x="21" y="25" text-anchor="middle" font-size="2.2"
              fill="var(--mut)">estoque a custo</text>
          </svg>
          <div class="legend">${A.porLoja.map((l, idx) => `<div>
            <i style="background:${CORES[idx]}"></i>${ui.esc(l.nome)}
            <b>${nu(l.valor_estoque / total * 100, 1)}%</b></div>`).join('')}
          </div>
        </div>
      </div>
      <div class="card"><h3>Resultado por estabelecimento</h3>
        <div class="rolagem"><table>
          <thead><tr><th>Estabelecimento</th><th class="r">Produtos</th>
            <th class="r">% Estoque</th><th class="r">Estoque a custo</th>
            <th class="r">Excesso parado</th><th class="r">Rupturas</th>
            <th class="r">Estoque negativo</th><th class="r">Compra sugerida</th>
            <th></th></tr></thead>
          <tbody>${A.porLoja.map((l) => `<tr><td>${ui.esc(l.nome)}</td>
            <td class="r">${nu(l.produtos)}</td>
            <td class="r">${nu(l.valor_estoque / total * 100, 1)}%</td>
            <td class="r">${brl(l.valor_estoque)}</td>
            <td class="r">${brl(l.excesso_valor)}</td>
            <td class="r">${nu(l.rupturas)}</td>
            <td class="r neg">${nu(l.estoque_negativo)}</td>
            <td class="r">${brl(l.compra_valor)}</td>
            <td><div class="barra"><i style="width:${
              Math.round(l.compra_valor / maxCompra * 100)}%"></i></div></td>
            </tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="r">${nu(k.produtos)}*</td>
            <td class="r">100,0%</td><td class="r">${brl(total)}</td>
            <td class="r">${brl(tot('excesso_valor'))}</td>
            <td class="r">${nu(tot('rupturas'))}</td>
            <td class="r neg">${nu(tot('estoque_negativo'))}</td>
            <td class="r">${brl(tot('compra_valor'))}</td><td></td></tr></tfoot>
        </table></div>
        <p class="mut">* produtos distintos nas 4 lojas. Estoque negativo:
          quantidade de produtos com estoque abaixo de zero na loja.</p>
      </div>
    </section>`;
  }

  function topo() {
    const quando = carregadoEm ? carregadoEm.toLocaleString('pt-BR') : '—';
    return `<div class="topo"><span class="mut">Base: vendas set–nov/2026 (91 dias) ·
      atualizado em ${quando}</span><span>
      <button type="button" class="btn" id="dash-atualizar">Atualizar dados</button>
      <button type="button" class="btn" id="dash-csv">Exportar lista (CSV)</button></span></div>`;
  }

  function insights() {
    const lMaior = [...A.porLoja].sort((a, b) => b.excesso_valor - a.excesso_valor)[0];
    const cMaior = [...X.catsTodas].sort((a, b) => b.excesso - a.excesso)[0];
    const neg = A.porLoja.reduce((s2, l) => s2 + l.estoque_negativo, 0);
    const a = X.abc[0];
    const it = [
      `<b>${pct(k.excessoValor, k.valor_estoque)}</b> do estoque (${brl(k.excessoValor)}) está acima de 45 dias de cobertura;
        maior concentração em <b>${ui.esc(lMaior.nome)}</b> (${brl(lMaior.excesso_valor)}).`,
      cMaior ? `Categoria com mais excesso: <b>${ui.esc(cMaior.nome)}</b> — ${brl(cMaior.excesso)}
        (${pct(cMaior.excesso, cMaior.valor)} do estoque dela).` : '',
      `<b>${nu(k.rupturaItens)}</b> itens de giro em ruptura: transferências entre lojas resolvem ${brl(k.transfValor)}
        e a compra sugerida restante é ${brl(k.compraValor)}.`,
      `<b>${nu(neg)}</b> produtos com estoque negativo nas lojas — revisar entradas e inventário.`,
      `<b>${nu(A.precoZero.length)}</b> itens sem preço de venda e <b>${nu(A.precoCusto.length)}</b> vendendo no custo ou abaixo.`,
      `Curva ABC: <b>${nu(a.itens)}</b> itens (${pct(a.itens, X.nOrd)}) concentram 80% do valor em estoque.`,
      X.cobMedia == null ? '' : `Cobertura média dos itens com giro: <b>${nu(X.cobMedia)} dias</b>.`,
    ].filter(Boolean);
    return `<section class="card ins"><h3>Destaques da análise</h3><ul>${it.map((t) => `<li>${t}</li>`).join('')}</ul></section>`;
  }

  function painel() {
    const maxF = Math.max(...X.faixas.map((f) => f.valor), 1);
    const faixas = X.faixas.map((f) => hbr(f.nome,
      `<i style="width:${f.valor / maxF * 100}%;background:${f.cor}"></i>`,
      `${brl(f.valor)} · ${pct(f.valor, X.total)} · ${nu(f.itens)} it.`)).join('');
    const CC = [['ruptura', '#dc2626', 'Ruptura'], ['saudavel', '#16a34a', 'Saudável (5–45 d)'],
      ['excesso', '#f59e0b', 'Excesso (> 45 d)'], ['semgiro', '#64748b', 'Sem giro']];
    const lojas = A.porLoja.map((l, n) => {
      const c = X.comp[n];
      const t = CC.reduce((s2, [id]) => s2 + c[id], 0) || 1;
      return hbr(l.nome, CC.map(([id, cor]) => `<i style="width:${c[id] / t * 100}%;background:${cor}"
        title="${ui.esc(id)}: ${brl(c[id])}"></i>`).join(''), `excesso ${pct(c.excesso, t)}`);
    }).join('');
    const maxC = Math.max(...X.cats.map((c) => c.valor), 1);
    const cats = X.cats.map((c) => hbr(c.nome,
      `<i style="width:${c.valor / maxC * 100}%;background:#93c5fd"><b style="width:${
        c.valor > 0 ? c.excesso / c.valor * 100 : 0}%"></b></i>`,
      `${brl(c.valor)} · ${pct(c.excesso, c.valor)} exc.`)).join('');
    const abc = X.abc.map((c) => hbr(`Classe ${c.n}`,
      `<i style="width:${c.valor / X.total * 100}%;background:${['#2563eb', '#7c3aed', '#94a3b8'][X.abc.indexOf(c)]}"></i>`,
      `${pct(c.valor, X.total)} do valor · ${nu(c.itens)} it.`)).join('');
    return `<section class="grid g2">
      <div class="card"><h3>Estoque a custo por faixa de cobertura</h3>${faixas}
        <p class="mut">Valor em estoque a custo agrupado pelos dias de cobertura (estoque ÷ venda média diária).</p></div>
      <div class="card"><h3>Saúde do estoque por loja</h3>
        <div class="leg">${CC.map(([, cor, nome]) => `<span><i style="background:${cor}"></i>${nome}</span>`).join('')}</div>
        ${lojas}<p class="mut">Participação de cada situação no valor em estoque da loja.</p></div>
      <div class="card"><h3>Top 10 categorias por valor em estoque</h3>
        <div class="leg"><span><i style="background:#93c5fd"></i>Estoque</span><span><i style="background:#f59e0b"></i>Parte em excesso</span></div>
        ${cats}</div>
      <div class="card"><h3>Curva ABC do estoque</h3>${abc}
        <p class="mut">A: até 80% do valor · B: até 95% · C: restante. Itens com estoque positivo.</p></div>
    </section>`;
  }

  function linhasCurva() {
    return (curvaAtual?.lista || []).map((i, n) => {
      const est = e4(i.produto_id);
      return { n: n + 1, i, est, tot: est.reduce((a, v) => a + (v || 0), 0), foto: imagens?.get(i.produto_id) };
    });
  }
  function imprimirCurva() {
    if (!curvaAtual?.lista?.length) { ui.toast('Nada para imprimir.', 'erro'); return; }
    const { lista, perf, total, lojasEnc, totaisEst, totalEst } = curvaAtual;
    const titulo = `Curva A da Holding ${perf ? 'Perfumaria' : 'Geral'} — setembro a novembro de 2026`;
    const estFmt = (v) => v == null ? 'não cadastrado' : `<span style="color:${v < 0 ? '#c62828' : v > 0 ? '#00897b' : '#ef6c00'};font-weight:700">${nu(v, 2)}</span>`;
    const linhas = linhasCurva().map(({ n, i, est, tot, foto }) => `<tr><td><b>${n}</b></td>
      <td class="foto">${foto ? `<img src="${ui.esc(foto)}" alt="" referrerpolicy="no-referrer">` : '—'}</td>
      <td class="mono">${ui.esc(i.sku)}</td><td class="mono">${ui.esc(i.ean || '—')}</td>
      <td>${ui.esc(i.descricao)}<br><span class="sub">${ui.esc(i.categoria)}</span></td>
      <td>${ui.esc(i.unidade || '')}</td><td class="num">${i.preco ? brl(i.preco) : '—'}</td>
      ${est.map((v) => `<td class="num">${estFmt(v)}</td>`).join('')}
      <td class="num">${estFmt(tot)}</td><td class="num">${nu(i.qtd, 1)}</td>
      <td class="num">${nu(i.participacao_pct, 2)}%</td><td class="num"><b>${brl(i.valor)}</b></td></tr>`).join('');
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title><style>
      *{box-sizing:border-box}body{margin:0;padding:24px 26px;font-family:"Segoe UI",Arial,sans-serif;color:#111827;font-size:11px}
      h1{font-size:20px;margin:0 0 4px;color:#0f2744}.sub{color:#6b7280;font-size:10px}
      .topo{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f2744;padding-bottom:10px;margin-bottom:14px}
      .direita{text-align:right;font-size:10px;line-height:1.5}table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #d1d5db;padding:4px 6px;text-align:left}th{background:#0f2744;color:#fff;font-size:8.5px;text-transform:uppercase}
      th .sub{color:#c7d2fe}.num{text-align:right;font-variant-numeric:tabular-nums}.mono{font-family:ui-monospace,Consolas,monospace}
      td.foto{text-align:center}td.foto img{width:34px;height:34px;object-fit:contain}tfoot th{background:#e5e7eb;color:#111827}
      .rodape{margin-top:10px;font-size:8.5px;color:#6b7280}@page{size:A4 landscape;margin:10mm}</style></head><body>
      <div class="topo"><div><h1>${titulo}</h1><div class="sub">${nu(lista.length)} SKUs concentram 80% do valor de venda (${brl(lista.reduce((s2,i)=>s2+i.valor,0))} de ${brl(total)}), todas as lojas${perf ? ', só categoria PERFUMARIA' : ''}. Preço de Venda: preço on-line mais frequente nas lojas. Estoques atuais por loja.</div></div>
      <div class="direita">Emissão: <strong>${new Date().toLocaleDateString('pt-BR')}</strong><br>Base: ${lista.length} produtos</div></div>
      <table><thead><tr><th>#</th><th>Foto</th><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th><th class="num">Preço de Venda</th>
      ${lojasEnc.map(([a,b]) => `<th class="num">${a}<br><span class="sub">${b} · ESTOQUE</span></th>`).join('')}
      <th class="num">Total</th><th class="num">Qtde Vendida</th><th class="num">% Participação</th><th class="num">Venda</th></tr></thead>
      <tbody>${linhas}</tbody><tfoot><tr><th colspan="7" class="num">Total (${nu(lista.length)} itens)</th>
      ${totaisEst.map((v) => `<th class="num">${estFmt(v)}</th>`).join('')}<th class="num">${estFmt(totalEst)}</th>
      <th class="num">${nu(lista.reduce((s2,i)=>s2+i.qtd,0),1)}</th><th class="num">${nu(lista.reduce((s2,i)=>s2+i.participacao_pct,0),2)}%</th>
      <th class="num">${brl(lista.reduce((s2,i)=>s2+i.valor,0))}</th></tr></tfoot></table>
      <div class="rodape">Documento gerado pelo Dashboard de Produtos por Estabelecimento em ${new Date().toLocaleString('pt-BR')}.</div>
      <script>window.onload=function(){window.print();};<\/script></body></html>`;
    const janela = window.open('', '_blank');
    if (!janela) { ui.toast('Libere pop-ups para imprimir.', 'erro'); return; }
    janela.document.write(html); janela.document.close();
  }
  async function exportarCurva(botao) {
    if (!curvaAtual?.lista?.length) { ui.toast('Nada para exportar.', 'erro'); return; }
    botao.disabled = true;
    try {
      const { lista, perf, lojasEnc } = curvaAtual;
      const dados = [['#','SKU','EAN','Descrição','Categoria','Un.','Preço de Venda',
        ...lojasEnc.map(([a,b]) => `${a} - ${b} Estoque`), 'Total Estoque','Qtde Vendida','% Participação','Venda']];
      for (const { n, i, est, tot } of linhasCurva()) {
        dados.push([n, i.sku, i.ean || '', i.descricao || '', i.categoria || '', i.unidade || '',
          i.preco || '', ...est.map((v) => v ?? ''), tot, i.qtd, i.participacao_pct / 100, i.valor]);
      }
      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(dados);
      planilha['!cols'] = [{wch:6},{wch:12},{wch:16},{wch:48},{wch:18},{wch:6},{wch:14},
        ...lojasEnc.map(() => ({wch:18})), {wch:14},{wch:14},{wch:14},{wch:16}];
      for (let r = 2; r <= dados.length; r++) {
        if (planilha[`G${r}`]) planilha[`G${r}`].z = '"R$" #,##0.00';
        for (const c of ['H','I','J','K','L']) if (planilha[`${c}${r}`]) planilha[`${c}${r}`].z = '#,##0.00';
        if (planilha[`M${r}`]) planilha[`M${r}`].z = '#,##0.0';
        if (planilha[`N${r}`]) planilha[`N${r}`].z = '0.00%';
        if (planilha[`O${r}`]) planilha[`O${r}`].z = '"R$" #,##0.00';
      }
      const livro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(livro, planilha, perf ? 'Curva A Perfumaria' : 'Curva A Geral');
      const bytes = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a'); a.href = url;
      a.download = `curva-a-holding-${perf ? 'perfumaria' : 'geral'}-${new Date().toISOString().slice(0,10)}.xlsx`;
      a.click(); URL.revokeObjectURL(url);
      ui.toast(`${lista.length} produto(s) exportado(s).`);
    } catch (erro) { ui.toast(erro.message, 'erro'); }
    finally { botao.disabled = false; }
  }

  async function gerarCurvaRupturas(botao) {
    if (!curvaAtual?.lista?.length || curvaAtual.perf) { ui.toast('Abra a Curva A da Holding Geral.', 'erro'); return; }
    const abaExt = window.open('about:blank', '_blank');
    if (abaExt) abaExt.document.write('<p style="font-family:system-ui;padding:24px">Gerando Curva A Rupturas…</p>');
    const textoBotao = botao.textContent;
    botao.disabled = true;
    try {
      const { lista, lojasEnc } = curvaAtual;
      const itemLoja = new Map(A.itens.map((i) => [`${i.produto_id}|${i.loja_id}`, i]));
      const selecionados = [];
      const contagemLoja = [0, 0, 0, 0];
      for (const [n, i] of lista.entries()) {
        if (String(i.sku) === '100255') continue;
        const est = e4(i.produto_id);
        const situacoes = [];
        est.forEach((estoque, idx) => {
          const item = itemLoja.get(`${i.produto_id}|${LOJAS[idx][0]}`);
          let motivo = '';
          // Produto não cadastrado na loja não é alerta neste relatório.
          if (estoque != null && estoque <= 0) motivo = estoque < 0 ? 'estoque negativo' : 'estoque zerado';
          else if (item && !item.excl_giro && item.media > 0 && item.cobertura != null && item.cobertura < 5) {
            motivo = `cobertura ${nu(item.cobertura, 1)} d`;
          }
          if (motivo) { situacoes.push({ idx, motivo }); contagemLoja[idx] += 1; }
        });
        if (situacoes.length) selecionados.push({ n: n + 1, i, est,
          tot: est.reduce((a, v) => a + (v || 0), 0), foto: imagens?.get(i.produto_id), situacoes });
      }
      if (!selecionados.length) throw new Error('Nenhum produto da Curva A está em ruptura ou estoque baixo.');
      botao.textContent = 'Publicando…';
      const titulo = 'Curva A Rupturas — setembro a novembro de 2026';
      const estFmt = (v, alerta) => v == null ? '—'
        : `<span style="color:${v < 0 ? '#c62828' : v > 0 ? '#00897b' : '#ef6c00'};font-weight:700">${nu(v, 2)}</span>${alerta ? ' <span class="alerta">⚠</span>' : ''}`;
      const totaisEst = [0,1,2,3].map((idx) => selecionados.reduce((s2,x)=>s2+(x.est[idx]||0),0));
      const totalEst = totaisEst.reduce((a,b)=>a+b,0);
      const linhas = selecionados.map(({ n, i, est, tot, foto, situacoes }) => {
        const alertas = new Set(situacoes.map((x) => x.idx));
        return `<tr><td><b>${n}</b></td>
        <td class="foto">${foto ? `<img src="${ui.esc(foto)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(document.createTextNode('—'))">` : '—'}</td>
        <td class="mono">${ui.esc(i.sku)}</td><td class="mono">${ui.esc(i.ean || '—')}</td>
        <td>${ui.esc(i.descricao)}<br><span class="sub">${ui.esc(i.categoria)}</span></td>
        <td>${ui.esc(i.unidade || '')}</td><td class="num">${i.preco ? brl(i.preco) : '—'}</td>
        ${est.map((v, idx) => `<td class="num ${alertas.has(idx) ? 'celula-alerta' : ''}">${estFmt(v, alertas.has(idx))}</td>`).join('')}
        <td class="num">${estFmt(tot, false)}</td><td class="num">${nu(i.qtd, 1)}</td>
        <td class="num">${nu(i.participacao_pct, 2)}%</td><td class="num"><b>${brl(i.valor)}</b></td>
        <td>${situacoes.map(({idx,motivo}) => `<span class="badge">${lojasEnc[idx][0]} · ${ui.esc(motivo)}</span>`).join(' ')}</td></tr>`;
      }).join('');
      const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title><style>
        *{box-sizing:border-box}body{margin:0;padding:24px 26px;font-family:"Segoe UI",Arial,sans-serif;color:#111827;font-size:11px;background:#f8fafc}
        h1{font-size:20px;margin:0 0 4px;color:#0f2744}.sub{color:#6b7280;font-size:10px}
        .topo{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f2744;padding-bottom:10px;margin-bottom:12px;background:#fff;padding:16px;border-radius:12px}
        .direita{text-align:right;font-size:10px;line-height:1.5}.resumo{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}
        .resumo span{background:#fff;border:1px solid #d1d5db;border-radius:999px;padding:6px 10px;font-weight:700}
        .rolagem{overflow:auto;background:#fff;border-radius:12px}table{width:100%;border-collapse:collapse;min-width:1280px}
        th,td{border:1px solid #d1d5db;padding:4px 6px;text-align:left;vertical-align:middle}th{background:#0f2744;color:#fff;font-size:8.5px;text-transform:uppercase}
        th .sub{color:#c7d2fe}.num{text-align:right;font-variant-numeric:tabular-nums}.mono{font-family:ui-monospace,Consolas,monospace}
        td.foto{text-align:center}td.foto img{width:34px;height:34px;object-fit:contain}tfoot th{background:#e5e7eb;color:#111827}
        .celula-alerta{background:#fff1f2}.alerta{color:#c62828;font-weight:800}.badge{display:inline-block;background:#fee2e2;color:#991b1b;border-radius:999px;padding:2px 7px;margin:1px;font-size:9px;font-weight:700;white-space:nowrap}
        .rodape{margin-top:10px;font-size:8.5px;color:#6b7280}@page{size:A4 landscape;margin:10mm}@media print{body{background:#fff;padding:0}.rolagem{overflow:visible}table{min-width:0}}</style></head><body>
        <div class="topo"><div><h1>${titulo}</h1><div class="sub">Mesmo relatório da Curva A da Holding Geral, somente com produtos em ruptura ou estoque baixo em pelo menos uma loja. Critério do Dashboard: estoque zerado/negativo ou cobertura menor que 5 dias (estoque atual ÷ venda média diária set–nov/2026). SKU 100255 excluído e produto não cadastrado na loja não conta como alerta. Posição original da Curva A preservada na coluna #.</div></div>
        <div class="direita">Emissão: <strong>${new Date().toLocaleString('pt-BR')}</strong><br>${nu(selecionados.length)} de ${nu(lista.length)} produtos da Curva A</div></div>
        <div class="resumo">${lojasEnc.map(([a,b],idx)=>`<span>${a} · ${b}: ${nu(contagemLoja[idx])} em alerta</span>`).join('')}</div>
        <div class="rolagem"><table><thead><tr><th>#</th><th>Foto</th><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th><th class="num">Preço de Venda</th>
        ${lojasEnc.map(([a,b]) => `<th class="num">${a}<br><span class="sub">${b} · ESTOQUE</span></th>`).join('')}
        <th class="num">Total</th><th class="num">Qtde Vendida</th><th class="num">% Participação</th><th class="num">Venda</th><th>Lojas em ruptura / estoque baixo</th></tr></thead>
        <tbody>${linhas}</tbody><tfoot><tr><th colspan="7" class="num">Total (${nu(selecionados.length)} itens)</th>
        ${totaisEst.map((v) => `<th class="num">${estFmt(v, false)}</th>`).join('')}<th class="num">${estFmt(totalEst, false)}</th>
        <th class="num">${nu(selecionados.reduce((s2,x)=>s2+x.i.qtd,0),1)}</th><th class="num">${nu(selecionados.reduce((s2,x)=>s2+x.i.participacao_pct,0),2)}%</th>
        <th class="num">${brl(selecionados.reduce((s2,x)=>s2+x.i.valor,0))}</th><th></th></tr></tfoot></table></div>
        <div class="rodape">Documento gerado pelo Dashboard de Produtos por Estabelecimento em ${new Date().toLocaleString('pt-BR')}. Preço de Venda: preço on-line mais frequente nas lojas. Estoques atuais por loja.</div>
        </body></html>`;
      const { data, error } = await sb.from('config_publicacao')
        .select('github_token').eq('id', 1).maybeSingle();
      if (error || !data?.github_token) throw new Error('Sem permissão ou token de publicação não configurado.');
      const d = new Date(); const dois = (v) => String(v).padStart(2, '0');
      const nome = `curva-a-rupturas-${d.getFullYear()}${dois(d.getMonth()+1)}${dois(d.getDate())}-${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}.html`;
      const bytes = new TextEncoder().encode(html); let binario = '';
      for (let i = 0; i < bytes.length; i += 8192) binario += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      const resp = await fetch(`https://api.github.com/repos/jmarysystems/temporario/contents/${nome}`, {
        method: 'PUT', headers: { Authorization: `Bearer ${data.github_token}`,
          Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Relatório ${nome}`, content: btoa(binario) }),
      });
      if (!resp.ok) { const erroGit = await resp.json().catch(() => ({})); throw new Error(erroGit.message || `GitHub ${resp.status}`); }
      const url = `https://www.jmarysystems.com.br/temporario/${nome}`;
      botao.textContent = 'Aguardando link…';
      const limite = Date.now() + 180000; let ok = false;
      while (Date.now() < limite && !ok) {
        try { ok = (await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' })).ok; } catch { /* publicando */ }
        if (!ok) await new Promise((r) => setTimeout(r, 5000));
      }
      if (abaExt) abaExt.location.href = url;
      ui.toast(ok ? `Curva A Rupturas gerada: ${selecionados.length} produto(s).` : `Publicado, link ainda atualizando: ${url}`);
    } catch (erro) {
      if (abaExt) abaExt.close();
      ui.toast(erro.message, 'erro');
    } finally { botao.disabled = false; botao.textContent = textoBotao; }
  }

  function desenhar() {
    const L = listas();
    const resumo = aba === 'resumo';
    raiz.innerHTML = `
    <style>${CSS}</style>
    <div class="dash">
      ${topo()}
      <nav class="abas">
        ${ABAS.map(([id, rotulo]) => `<button type="button"
          class="aba ${id === aba ? 'ativa' : ''}" data-aba="${id}">${ui.esc(rotulo)}
          ${id === 'resumo' ? '' : `<span class="n">${nu(L[id].length)}</span>`}</button>`).join('')}
      </nav>
      ${resumo ? `
      <section class="grid kpis">
        <div class="card kpi"><div class="l">Produtos analisados</div><div class="v">${nu(k.produtos)}</div><div class="s">${nu(k.vinculos)} vínculos loja-produto</div></div>
        <div class="card kpi hl"><div class="l">Valor em estoque (custo)</div><div class="v">${brl(k.valor_estoque)}</div><div class="s">${nu(k.estoque_un)} unidades em estoque</div></div>
        <div class="card kpi"><div class="l">Excesso &gt; 45 dias</div><div class="v">${nu(k.excessoItens)} itens</div><div class="s">${brl(k.excessoValor)} (${pct(k.excessoValor, k.valor_estoque)} do estoque) acima de 45 dias</div></div>
        <div class="card kpi"><div class="l">Ruptura &lt; 5 dias</div><div class="v">${nu(k.rupturaItens)} itens</div><div class="s">${pct(k.rupturaItens, X.itensGiro)} dos ${nu(X.itensGiro)} itens com giro</div></div>
        <div class="card kpi"><div class="l">Compra sugerida</div><div class="v">${brl(k.compraValor)}</div><div class="s">${nu(k.compraItens)} itens até 5 dias de cobertura</div></div>
        <div class="card kpi"><div class="l">Transferível entre lojas</div><div class="v">${brl(k.transfValor)}</div><div class="s">${nu(k.transfItens)} transferências sugeridas</div></div>
        <div class="card kpi"><div class="l">Cobertura média</div><div class="v">${X.cobMedia == null ? '—' : `${nu(X.cobMedia)} dias`}</div><div class="s">venda diária a custo ${brl(X.cmv)}</div></div>
        <div class="card kpi"><div class="l">Preço a corrigir</div><div class="v">${nu(A.precoZero.length + A.precoCusto.length)} itens</div><div class="s">${nu(A.precoZero.length)} sem preço · ${nu(A.precoCusto.length)} ≤ custo</div></div>
      </section>
      ${insights()}
      ${graficos()}
      ${painel()}` : `
      <div class="filtros">
        <label>Loja <select id="dash-loja"><option value="">Todas as lojas</option>
          ${LOJAS.map(([id, nome]) => `<option value="${id}" ${id === lojaFiltro ? 'selected' : ''}>${ui.esc(nome)}</option>`).join('')}
        </select></label>
        <label>Categoria <select id="dash-categoria"><option value="">Todas as categorias</option>
          ${categoriasLista.map((c) => `<option value="${ui.esc(c)}" ${c === categoriaFiltro ? 'selected' : ''}>${ui.esc(c)}</option>`).join('')}
        </select></label>
      </div>
      <section class="card lista">${conteudoAba(L)}</section>`}
      <p class="metodologia">Metodologia: venda média diária = quantidade vendida set+out+nov/2026 ÷ 91 dias; cobertura = estoque ÷ média diária; excesso acima de 45 dias; ruptura abaixo de 5 dias; compra sugerida até 5 dias; transferência da loja com excesso (&gt;45 dias) para a loja em ruptura (&lt;5 dias), limitada ao excedente da origem acima de 30 dias. Fora do giro: HORTIFRUTI, SKUs 100255/100104 e descrição começando com TX. Fora da análise de preço: produtos UC (uso e consumo). Curva A da Holding: SKUs até 80% do valor de venda set–nov/2026, todas as lojas; Perfumaria só categoria PERFUMARIA.</p>
    </div>`;
    const selLoja = raiz.querySelector('#dash-loja');
    if (selLoja) selLoja.addEventListener('change', (e) => { lojaFiltro = e.target.value; desenhar(); });
    const selCat = raiz.querySelector('#dash-categoria');
    if (selCat) selCat.addEventListener('change', (e) => { categoriaFiltro = e.target.value; desenhar(); });
    raiz.querySelector('#dash-atualizar').addEventListener('click', () => { recarregar(); render(raiz, ctx); });
    raiz.querySelector('#dash-csv').addEventListener('click', () => {
      const tb = raiz.querySelector('section.lista table');
      if (!tb) { ui.toast('Abra uma lista para exportar.'); return; }
      const csv = [...tb.rows].map((r) => [...r.cells].map((c) => `"${c.innerText.replace(/\s*\n\s*/g, ' ').replace(/"/g, '""').trim()}"`).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `dashboard-${aba}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click(); URL.revokeObjectURL(a.href);
    });
    for (const b of raiz.querySelectorAll('.aba')) {
      b.addEventListener('click', () => { aba = b.dataset.aba; desenhar(); });
    }
    if (RUP_CFG[aba]) montarRup(aba);
    raiz.querySelector('#curva-imprimir')?.addEventListener('click', imprimirCurva);
    const btnExp = raiz.querySelector('#curva-exportar');
    if (btnExp) btnExp.addEventListener('click', () => exportarCurva(btnExp));
    const btnRup = raiz.querySelector('#curva-rupturas');
    if (btnRup) btnRup.addEventListener('click', () => gerarCurvaRupturas(btnRup));
  }
  desenhar();
}
