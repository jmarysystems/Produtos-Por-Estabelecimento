// Relatório "Produtos Sem Venda": coleta ao vivo no Supabase e prepara os dados
// (lojas, categorias, maiores estoques e parados com margem alta) para o modelo
// assets/data/sem-venda-template.html.
import { sb, listar } from '../api.js?v=20261205g';

async function paginar(montar, teto = 500000) {
  const LOTE = 1000;
  const saida = [];
  let inicio = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await montar().range(inicio, inicio + LOTE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    saida.push(...data);
    if (data.length < LOTE) break;
    inicio += LOTE;
    if (inicio >= teto) break;
  }
  return saida;
}

const ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const r0 = (x) => Math.round(Number(x) || 0);
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const dd = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

const TOP = 30; // itens por loja nas listas de ranking

export async function coletarSemVenda(meses, dizer) {
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  const ano = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;
  const diasAno = Math.round((ontem - new Date(ano, 0, 1)) / 864e5) + 1;

  // meses buscados: ano corrente até o mês atual + os 3 meses de referência
  const alvo = new Map();
  for (let m = 1; m <= mesAtual; m += 1) alvo.set(ano * 100 + m, { ano, mes: m });
  meses.forEach((x) => alvo.set(x.ano * 100 + x.mes, x));
  const lista = [...alvo.values()];

  let feitos = 0;
  dizer('Buscando vendas…');
  const vendas = (await Promise.all(lista.map(async ({ ano: a, mes }) => {
    const linhas = await paginar(() => sb.from('produto_vendas_mensais')
      .select('loja_id, produto_id, quantidade, valor_venda, valor_lucro')
      .eq('ano', a).eq('mes', mes).order('id'));
    feitos += 1;
    dizer(`Vendas carregadas: ${feitos}/${lista.length} meses…`);
    return linhas.map((x) => ({ ...x, chave: a * 100 + mes }));
  }))).flat();

  dizer('Buscando estoque atual…');
  const vinculos = await paginar(() => sb.from('produto_por_estabelecimento')
    .select('loja_id, produto_id, estoque, preco_online, custo_reposicao, custo_ultima_compra,'
      + ' produtos!inner(sku, descricao, categoria_id)').order('id'));

  dizer('Buscando categorias e lojas…');
  const produtos = await paginar(() => sb.from('produtos').select('id, categoria_id').order('id'));
  const categorias = await listar('arm_categorias', {});
  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  const nomeCat = new Map(categorias.map((c) => [c.id, String(c.descricao || '').slice(0, 20)]));
  const catDoProduto = new Map(produtos.map((p) => [p.id, nomeCat.get(p.categoria_id) || 'SEM CATEGORIA']));
  const ixLoja = new Map(lojas.map((l, i) => [l.id, i]));

  dizer('Calculando…');
  const refIdx = new Map(meses.map((m, i) => [m.ano * 100 + m.mes, i]));
  const chaveAtual = ano * 100 + mesAtual;

  // vendas por (loja, produto) e por loja
  const porItem = new Map();
  const porLoja = lojas.map(() => ({ v: [0, 0, 0], q: [0, 0, 0], qa: 0, l3: 0 }));
  const vendaCat = new Map(); // cat|ix -> {v3,l3}
  for (const v of vendas) {
    const ix = ixLoja.get(v.loja_id);
    if (ix === undefined) continue;
    const q = Number(v.quantidade) || 0;
    const vv = Number(v.valor_venda) || 0;
    const vl = Number(v.valor_lucro) || 0;
    const k = `${v.loja_id}|${v.produto_id}`;
    let it = porItem.get(k);
    if (!it) { it = { v3: 0, l3: 0, q3: 0, qa: 0, ult: 0, tem3: false }; porItem.set(k, it); }
    const i = refIdx.get(v.chave);
    if (i !== undefined) {
      it.v3 += vv; it.l3 += vl; it.q3 += q; it.tem3 = true;
      porLoja[ix].v[i] += vv; porLoja[ix].q[i] += q; porLoja[ix].l3 += vl;
      const cat = catDoProduto.get(v.produto_id) || 'SEM CATEGORIA';
      const ck = `${cat}|${ix}`;
      const c = vendaCat.get(ck) || { cat, ix, v3: 0, l3: 0 };
      c.v3 += vv; c.l3 += vl; vendaCat.set(ck, c);
    }
    if (v.chave === chaveAtual) { it.qa += q; porLoja[ix].qa += q; }
    if (q > 0 && v.chave > it.ult) it.ult = v.chave;
  }

  // itens com estoque
  const itens = [];
  for (const v of vinculos) {
    const ix = ixLoja.get(v.loja_id);
    const est = Number(v.estoque) || 0;
    const prc = Number(v.preco_online) || 0;
    const cu = Number(v.custo_reposicao ?? v.custo_ultima_compra) || 0;
    if (ix === undefined || !(est > 0) || !(prc > 0) || !(cu > 0)) continue;
    const it = porItem.get(`${v.loja_id}|${v.produto_id}`) || { v3: 0, l3: 0, q3: 0, qa: 0, ult: 0, tem3: false };
    let dias;
    if (it.qa > 0) dias = 0;
    else if (!it.ult) dias = diasAno;
    else {
      const fim = new Date(Math.floor(it.ult / 100), it.ult % 100, 0);
      dias = Math.max(1, Math.round((ontem - fim) / 864e5));
    }
    itens.push({
      ix, sku: v.produtos.sku, d: String(v.produtos.descricao || '').slice(0, 30),
      cat: catDoProduto.get(v.produto_id) || 'SEM CATEGORIA',
      est, cu, prc, v3: it.v3, l3: it.l3, q3: it.tem3 ? it.q3 : null, qa: it.qa, dias, vc: est * cu,
    });
  }

  const linha = (x) => [x.ix, x.sku, x.d, x.cat, r0(x.est), r2(x.cu), r2(x.prc),
    r1((100 * (x.prc - x.cu)) / x.prc), x.v3 ? r1((100 * x.l3) / x.v3) : null,
    x.q3 == null ? null : r0(x.q3), r0(x.qa), x.dias, r0(x.vc)];

  // lojas
  const L = lojas.map((l, ix) => {
    const its = itens.filter((x) => x.ix === ix);
    const soma = (f, g = () => true) => r0(its.filter(g).reduce((s, x) => s + f(x), 0));
    const pl = porLoja[ix];
    return [ix, l.nome, r0(pl.v[0]), r0(pl.v[1]), r0(pl.v[2]), r0(pl.l3),
      r0(pl.q[0]), r0(pl.q[1]), r0(pl.q[2]), r0(pl.qa),
      its.length, soma((x) => x.vc), soma((x) => x.est * x.prc), soma((x) => x.vc, (x) => x.dias >= 45),
      its.filter((x) => x.dias >= 45).length,
      soma((x) => x.vc, (x) => x.dias === 0),
      soma((x) => x.vc, (x) => x.dias >= 1 && x.dias <= 44 && x.dias < diasAno),
      soma((x) => x.vc, (x) => x.dias >= 45 && x.dias <= 106 && x.dias < diasAno),
      soma((x) => x.vc, (x) => x.dias >= 107 && x.dias < diasAno),
      soma((x) => x.vc, (x) => x.dias >= diasAno)];
  });

  // categorias: 12 maiores em estoque + OUTRAS
  const totCat = new Map();
  itens.forEach((x) => totCat.set(x.cat, (totCat.get(x.cat) || 0) + x.vc));
  const top12 = new Set([...totCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map((e) => e[0]));
  const grp = (c) => (top12.has(c) ? c : 'OUTRAS');
  const mc = new Map();
  const pega = (c, ix) => {
    const k = `${c}|${ix}`;
    if (!mc.has(k)) mc.set(k, { c, ix, vc: 0, p45: 0, v3: 0, l3: 0 });
    return mc.get(k);
  };
  itens.forEach((x) => { const o = pega(grp(x.cat), x.ix); o.vc += x.vc; if (x.dias >= 45) o.p45 += x.vc; });
  vendaCat.forEach((s) => { const o = pega(grp(s.cat), s.ix); o.v3 += s.v3; o.l3 += s.l3; });
  const C = [...mc.values()].map((o) => [o.c, o.ix, r0(o.vc), r0(o.p45), r0(o.v3), r0(o.l3)]);

  // rankings por loja
  const E = [];
  const P = [];
  lojas.forEach((l, ix) => {
    const its = itens.filter((x) => x.ix === ix);
    its.slice().sort((a, b) => b.vc - a.vc).slice(0, TOP).forEach((x) => E.push(linha(x)));
    its.filter((x) => x.dias >= 45 && (x.prc - x.cu) / x.prc >= 0.40 && x.vc >= 50)
      .sort((a, b) => b.dias - a.dias || b.vc - a.vc).slice(0, TOP).forEach((x) => P.push(linha(x)));
  });

  const dias3 = meses.reduce((s, m) => s + new Date(m.ano, m.mes, 0).getDate(), 0);
  return {
    meta: {
      m3: meses.map((m) => ABREV[m.mes - 1]),
      per: `${ABREV[meses[0].mes - 1]}–${ABREV[meses[meses.length - 1].mes - 1]}`,
      atual: ABREV[mesAtual - 1],
      diasPer: dias3,
      diasAno,
      ano,
      ate: dd(ontem),
    },
    L, C, E, P,
  };
}

export function montarHtmlSemVenda(modelo, d, dataGeracao) {
  const m = d.meta;
  const troca = {
    '{{PER}}': m.per, '{{atual}}': m.atual.toLowerCase(), '{{ANO}}': String(m.ano),
    '{{DIASANO}}': String(m.diasAno), '{{ATE}}': m.ate, '{{GERADO}}': dataGeracao,
  };
  let html = modelo.replace('/*__DADOS__*/null', () => JSON.stringify(d).replace(/</g, '\\u003c'));
  for (const [chave, valor] of Object.entries(troca)) html = html.split(chave).join(valor);
  return html;
}
