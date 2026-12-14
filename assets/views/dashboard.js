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
  for (const v of vendas) {
    const k = `${v.loja_id}|${v.produto_id}`;
    vendaQtd.set(k, (vendaQtd.get(k) || 0) + num(v.quantidade));
  }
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
          sku: d.sku, descricao: d.descricao, categoria: d.categoria,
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
    itens, transferencias, precoZero, precoCusto, compra, rupturaTransf, porLoja,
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
`;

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
    const produtos = await buscarTudo('produtos', 'id,sku,descricao,categoria_id',
      (q) => q.eq('ativo', true),
      (n) => avisarProgresso(`produtos ${nu(n)} registros`), 2);
    const categorias = await buscarTudo('arm_categorias', 'id,descricao', null, null, 1);
    const vendas = await buscarTudo('produto_vendas_mensais',
      'id,loja_id,produto_id,quantidade',
      (q) => q.eq('ano', 2026).in('mes', [9, 10, 11]),
      (n) => avisarProgresso(`vendas set–nov ${nu(n)} registros`), 2);
    return { ppe, produtos, categorias, vendas };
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
  let ppe, produtos, categorias, vendas;
  try {
    ({ ppe, produtos, categorias, vendas } = await preCarregar());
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
  let lojaFiltro = '';
  let categoriaFiltro = '';
  let aba = 'preco-zero';

  const ABAS = [
    ['preco-zero', 'Preço de Venda = 0'],
    ['preco-custo', 'Preço de Venda <= Preço de Custo'],
    ['excesso-transf', 'Top 20 Excessos para Transferir'],
    ['ruptura-transf', 'Top 20 Rupturas para Transferir'],
    ['ruptura-compra', 'Top 20 Rupturas para Comprar'],
  ];
  const daLoja = (i) => (!lojaFiltro || i.loja_id === lojaFiltro)
    && (!categoriaFiltro || i.categoria === categoriaFiltro);
  const categoriasLista = [...new Set(A.itens.map((i) => i.categoria))].sort();
  const listas = () => ({
    'preco-zero': A.precoZero.filter(daLoja),
    'preco-custo': A.precoCusto.filter(daLoja),
    'excesso-transf': A.transferencias
      .filter((t) => (!lojaFiltro || t.origem_id === lojaFiltro)
        && (!categoriaFiltro || t.categoria === categoriaFiltro)).slice(0, 20),
    'ruptura-transf': A.rupturaTransf.filter(daLoja).slice(0, 20),
    'ruptura-compra': A.compra.filter(daLoja).slice(0, 20),
  });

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
    if (aba === 'excesso-transf') {
      return `<p class="mut">Excessos de maiores valores (cobertura &gt; 45 dias) que podem
        sair da loja de origem para cobrir ruptura em outra loja.</p>` + tabela(
          [{ t: 'SKU / Descrição' }, { t: 'Origem (excesso)' },
           { t: 'Destino (ruptura)' }, { t: 'Qtd transferir', r: 1 },
           { t: 'Custo', r: 1 }, { t: 'Valor', r: 1 }],
          L['excesso-transf'].map((t) => `<tr>${tdProduto(t)}
            <td>${ui.esc(t.origem)}<br><span class="mut">estoque ${nu(t.estoque_origem, 3)}
              · ${cobFmt(t.cob_origem)}</span></td>
            <td>${ui.esc(t.destino)}<br><span class="mut">estoque ${nu(t.estoque_destino, 3)}
              · ${cobFmt(t.cob_destino)}</span></td>
            <td class="r">${nu(t.qtd, 3)}</td><td class="r">${brl(t.custo)}</td>
            <td class="r">${brl(t.valor)}</td></tr>`));
    }
    if (aba === 'ruptura-transf') {
      return `<p class="mut">Rupturas de alto giro (cobertura &lt; 5 dias, maior venda média diária primeiro) que podem ser
        resolvidas com transferência de outra loja, sem comprar.</p>` + tabela(
          [{ t: 'SKU / Descrição' }, { t: 'Origem (excesso)' },
           { t: 'Destino (ruptura)' }, { t: 'Estoque destino', r: 1 },
           { t: 'Cobertura', r: 1 }, { t: 'Venda média/dia', r: 1 }, { t: 'Necessidade 5 dias', r: 1 },
           { t: 'Recebe via transferência', r: 1 }, { t: 'Valor', r: 1 }],
          L['ruptura-transf'].map((i) => `<tr>${tdProduto(i)}
            <td>${i.origens.map((o) => `${ui.esc(o.origem)}<br>
              <span class="mut">estoque ${nu(o.estoque_origem, 3)} · ${cobFmt(o.cob_origem)}
              · envia ${nu(o.qtd, 3)}</span>`).join('<br>')}</td>
            <td>${ui.esc(i.loja)}</td>
            <td class="r">${nu(i.estoque, 3)}</td><td class="r">${cobFmt(i.cobertura)}</td>
            <td class="r">${nu(i.media, 3)}</td>
            <td class="r">${nu(i.necessidade, 3)}</td>
            <td class="r pos">${nu(i.recebido, 3)}</td>
            <td class="r">${brl(i.valor_recebido)}</td></tr>`));
    }
    return `<p class="mut">Rupturas de alto giro (cobertura &lt; 5 dias, maior venda média diária primeiro) sem transferência
      suficiente: compra sugerida até 5 dias de cobertura.</p>` + tabela(
        [{ t: 'SKU / Descrição' }, { t: 'Loja' }, { t: 'Estoque', r: 1 },
         { t: 'Cobertura', r: 1 }, { t: 'Venda média/dia', r: 1 },
         { t: 'Qtd comprar', r: 1 }, { t: 'Custo', r: 1 }, { t: 'Valor', r: 1 }],
        L['ruptura-compra'].map((i) => `<tr>${tdProduto(i)}<td>${ui.esc(i.loja)}</td>
          <td class="r">${nu(i.estoque, 3)}</td><td class="r">${cobFmt(i.cobertura)}</td>
          <td class="r">${nu(i.media, 3)}</td>
          <td class="r">${nu(i.qtd_sugerida, 3)}</td><td class="r">${brl(i.custo)}</td>
          <td class="r">${brl(i.valor_compra)}</td></tr>`));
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

  function desenhar() {
    const L = listas();
    raiz.innerHTML = `
    <style>${CSS}</style>
    <div class="dash">
      <section class="grid kpis">
        <div class="card kpi"><div class="l">Produtos analisados</div>
          <div class="v">${nu(k.produtos)}</div>
          <div class="s">${nu(k.vinculos)} vínculos loja-produto</div></div>
        <div class="card kpi hl"><div class="l">Valor em estoque (custo)</div>
          <div class="v">${brl(k.valor_estoque)}</div>
          <div class="s">${nu(k.estoque_un)} unidades em estoque</div></div>
        <div class="card kpi"><div class="l">Excesso &gt; 45 dias</div>
          <div class="v">${nu(k.excessoItens)} itens</div>
          <div class="s">${brl(k.excessoValor)} parados acima de 45 dias</div></div>
        <div class="card kpi"><div class="l">Ruptura &lt; 5 dias</div>
          <div class="v">${nu(k.rupturaItens)} itens</div>
          <div class="s">com giro e cobertura abaixo de 5 dias</div></div>
        <div class="card kpi"><div class="l">Compra sugerida</div>
          <div class="v">${brl(k.compraValor)}</div>
          <div class="s">${nu(k.compraItens)} itens até 5 dias de cobertura</div></div>
        <div class="card kpi"><div class="l">Transferível entre lojas</div>
          <div class="v">${brl(k.transfValor)}</div>
          <div class="s">${nu(k.transfItens)} transferências sugeridas</div></div>
      </section>
      ${graficos()}
      <div class="filtros">
        <label>Loja <select id="dash-loja">
          <option value="">Todas as lojas</option>
          ${LOJAS.map(([id, nome]) => `<option value="${id}"
            ${id === lojaFiltro ? 'selected' : ''}>${ui.esc(nome)}</option>`).join('')}
        </select></label>
        <label>Categoria <select id="dash-categoria">
          <option value="">Todas as categorias</option>
          ${categoriasLista.map((c) => `<option value="${ui.esc(c)}"
            ${c === categoriaFiltro ? 'selected' : ''}>${ui.esc(c)}</option>`).join('')}
        </select></label>
      </div>
      <nav class="abas">
        ${ABAS.map(([id, rotulo]) => `<button type="button"
          class="aba ${id === aba ? 'ativa' : ''}" data-aba="${id}">${ui.esc(rotulo)}
          <span class="n">${nu(L[id].length)}</span></button>`).join('')}
      </nav>
      <section class="card">${conteudoAba(L)}</section>
      <p class="metodologia">Metodologia: venda média diária = quantidade vendida
        set+out+nov/2026 ÷ 91 dias; cobertura = estoque ÷ média diária; excesso
        acima de 45 dias; ruptura abaixo de 5 dias; compra sugerida até 5 dias;
        transferência da loja com excesso (&gt;45 dias) para a loja em ruptura
        (&lt;5 dias), limitada ao excedente da origem acima de 30 dias. Fora do
        giro: HORTIFRUTI, SKUs 100255/100104 e descrição começando com TX. Fora
        da análise de preço: produtos UC (uso e consumo).</p>
    </div>`;
    raiz.querySelector('#dash-loja').addEventListener('change', (e) => {
      lojaFiltro = e.target.value;
      desenhar();
    });
    raiz.querySelector('#dash-categoria').addEventListener('change', (e) => {
      categoriaFiltro = e.target.value;
      desenhar();
    });
    for (const b of raiz.querySelectorAll('.aba')) {
      b.addEventListener('click', () => { aba = b.dataset.aba; desenhar(); });
    }
  }
  desenhar();
}
