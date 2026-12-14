// Dashboard de oportunidades (mesmo modelo do HTML de oportunidades):
// abas Preço de Venda = 0, Preço de Venda <= Preço de Custo,
// Top 10 Excessos para Transferir, Top 10 Rupturas para Transferir e
// Top 10 Rupturas para Comprar. Dados ao vivo do Supabase.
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

async function buscarTudo(tabela, select, aplicar) {
  let qc = sb.from(tabela).select('id', { count: 'exact', head: true });
  if (aplicar) qc = aplicar(qc);
  const { count, error: erroCount } = await qc;
  if (erroCount) throw new Error(erroCount.message);
  const paginas = Math.ceil((count || 0) / 1000);
  const linhas = [];
  for (let lote = 0; lote < paginas; lote += 10) {
    const pedidos = [];
    for (let p = lote; p < Math.min(lote + 10, paginas); p += 1) {
      let q = sb.from(tabela).select(select).order('id')
        .range(p * 1000, p * 1000 + 999);
      if (aplicar) q = aplicar(q);
      pedidos.push(q);
    }
    for (const { data, error } of await Promise.all(pedidos)) {
      if (error) throw new Error(error.message);
      linhas.push(...(data || []));
    }
  }
  return linhas;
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
    const custo = num(r.custo_reposicao) || num(r.custo_ultima_compra);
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
            valor_recebido: rec * it.custo });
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
  compra.sort((a, b) => b.valor_compra - a.valor_compra);
  rupturaTransf.sort((a, b) => b.valor_recebido - a.valor_recebido);

  return {
    itens, transferencias, precoZero, precoCusto, compra, rupturaTransf,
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

export async function render(raiz, ctx) {
  ctx.setTitulo('Dashboard');
  raiz.innerHTML = '<div class="carregando">Carregando dados do dashboard…</div>';
  const [ppe, produtos, categorias, vendas] = await Promise.all([
    buscarTudo('produto_por_estabelecimento',
      'id,loja_id,produto_id,estoque,preco_online,custo_reposicao,custo_ultima_compra'),
    buscarTudo('produtos', 'id,sku,descricao,categoria_id',
      (q) => q.eq('ativo', true)),
    buscarTudo('arm_categorias', 'id,descricao'),
    buscarTudo('produto_vendas_mensais', 'id,loja_id,produto_id,quantidade',
      (q) => q.eq('ano', 2026).in('mes', [9, 10, 11])),
  ]);
  const A = analisar(ppe, produtos, categorias, vendas);
  const k = A.kpis;
  let lojaFiltro = '';
  let aba = 'preco-zero';

  const ABAS = [
    ['preco-zero', 'Preço de Venda = 0'],
    ['preco-custo', 'Preço de Venda <= Preço de Custo'],
    ['excesso-transf', 'Top 10 Excessos para Transferir'],
    ['ruptura-transf', 'Top 10 Rupturas para Transferir'],
    ['ruptura-compra', 'Top 10 Rupturas para Comprar'],
  ];
  const daLoja = (i) => !lojaFiltro || i.loja_id === lojaFiltro;
  const listas = () => ({
    'preco-zero': A.precoZero.filter(daLoja),
    'preco-custo': A.precoCusto.filter(daLoja),
    'excesso-transf': A.transferencias
      .filter((t) => !lojaFiltro || t.origem_id === lojaFiltro).slice(0, 10),
    'ruptura-transf': A.rupturaTransf.filter(daLoja).slice(0, 10),
    'ruptura-compra': A.compra.filter(daLoja).slice(0, 10),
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
      return `<p class="mut">Maiores excessos (cobertura &gt; 45 dias) que podem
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
      return `<p class="mut">Maiores rupturas (cobertura &lt; 5 dias) que podem ser
        resolvidas com transferência de outra loja, sem comprar.</p>` + tabela(
          [{ t: 'SKU / Descrição' }, { t: 'Loja' }, { t: 'Estoque', r: 1 },
           { t: 'Cobertura', r: 1 }, { t: 'Necessidade 5 dias', r: 1 },
           { t: 'Recebe via transferência', r: 1 }, { t: 'Valor', r: 1 }],
          L['ruptura-transf'].map((i) => `<tr>${tdProduto(i)}<td>${ui.esc(i.loja)}</td>
            <td class="r">${nu(i.estoque, 3)}</td><td class="r">${cobFmt(i.cobertura)}</td>
            <td class="r">${nu(i.necessidade, 3)}</td>
            <td class="r pos">${nu(i.recebido, 3)}</td>
            <td class="r">${brl(i.valor_recebido)}</td></tr>`));
    }
    return `<p class="mut">Maiores rupturas (cobertura &lt; 5 dias) sem transferência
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
      <div class="filtros">
        <label>Loja <select id="dash-loja">
          <option value="">Todas as lojas</option>
          ${LOJAS.map(([id, nome]) => `<option value="${id}"
            ${id === lojaFiltro ? 'selected' : ''}>${ui.esc(nome)}</option>`).join('')}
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
    for (const b of raiz.querySelectorAll('.aba')) {
      b.addEventListener('click', () => { aba = b.dataset.aba; desenhar(); });
    }
  }
  desenhar();
}
