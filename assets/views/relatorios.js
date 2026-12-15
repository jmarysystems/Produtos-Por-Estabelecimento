// Relatórios gerados no app e publicados no repositório temporário.
// Primeiro relatório: Top 10 Produtos por Categoria de Alto Giro —
// Sugestão de Compras/Transferências.
import { sb, listar } from '../api.js?v=20261205g';
import * as ui from '../ui.js?v=20261205g';
import { coletarSemVenda, montarHtmlSemVenda } from './sem-venda.js?v=20261215b';

// ------------------------------------------- paginação (sem teto de 60 mil)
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

// -------------------------------------- publicação no repositório temporário
const REPO_TEMP = 'jmarysystems/temporario';
const URL_TEMP = 'https://www.jmarysystems.com.br/temporario';

function base64UTF8(texto) {
  const bytes = new TextEncoder().encode(texto);
  let binario = '';
  const bloco = 8192;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

function carimboData() {
  const agora = new Date();
  const dois = (n) => String(n).padStart(2, '0');
  return `${agora.getFullYear()}${dois(agora.getMonth() + 1)}${dois(agora.getDate())}`
    + `-${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
}

async function obterTokenPublicacao() {
  const { data, error } = await sb.from('config_publicacao')
    .select('github_token').eq('id', 1).maybeSingle();

  if (!error && data && data.github_token) return data.github_token;
  throw new Error('Token de publicação não configurado.');
}

async function publicarTemporario(html, prefixo) {
  const token = await obterTokenPublicacao();
  const nome = `${prefixo}-${carimboData()}.html`;

  const resposta = await fetch(
    `https://api.github.com/repos/${REPO_TEMP}/contents/${nome}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: `Relatório ${nome}`,
        content: base64UTF8(html),
      }),
    });

  if (!resposta.ok) {
    const erro = await resposta.json().catch(() => ({}));
    throw new Error(erro.message || `GitHub ${resposta.status}`);
  }

  return `${URL_TEMP}/${nome}`;
}

async function esperarPublicacao(url) {
  const limite = Date.now() + 180000;

  while (Date.now() < limite) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const resposta = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
      if (resposta.ok) return true;
    } catch (erro) {
      // ainda compilando
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((ok) => { setTimeout(ok, 5000); });
  }

  return false;
}

// ------------------------------------------- meses de referência (3 últimos completos)
function mesesReferencia() {
  const hoje = new Date();
  // mês atual (0-11); o último mês completo é o anterior
  let ano = hoje.getFullYear();
  let mes = hoje.getMonth(); // 0 = janeiro do ano corrente... mês anterior em 0-11
  const meses = [];
  for (let i = 3; i >= 1; i -= 1) {
    let m = mes - i;
    let a = ano;
    while (m < 0) { m += 12; a -= 1; }
    meses.push({ ano: a, mes: m + 1 });
  }
  return meses;
}

const NOME_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function rotuloMeses(meses) {
  return meses.map(({ ano, mes }) => `${NOME_MES[mes - 1]}/${ano}`).join(', ');
}

// ------------------------------------------- coleta dos dados de alto giro
async function coletarDadosGiro(meses, dizer) {
  const porAno = {};
  for (const { ano, mes } of meses) {
    (porAno[ano] = porAno[ano] || []).push(mes);
  }

  dizer('Buscando vendas dos últimos 3 meses…');
  let vendas = [];
  for (const [ano, listaMeses] of Object.entries(porAno)) {
    // eslint-disable-next-line no-await-in-loop
    const lote = await paginar(() => sb.from('produto_vendas_mensais')
      .select('loja_id, produto_id, quantidade, valor_venda')
      .eq('ano', Number(ano)).in('mes', listaMeses));
    vendas.push(...lote);
  }
  dizer(`Vendas carregadas: ${vendas.length.toLocaleString('pt-BR')} linhas. Buscando estoque atual…`);

  const vinculos = await paginar(() => sb.from('produto_por_estabelecimento')
    .select('loja_id, produto_id, estoque, preco_online, custo_reposicao,'
      + ' produtos!inner(sku, descricao, unidade, categoria_id, marca_id, familia_id)'));
  dizer(`Estoque carregado: ${vinculos.length.toLocaleString('pt-BR')} vínculos. Buscando categorias…`);

  const categorias = await listar('arm_categorias', {});
  const mapaCategoria = new Map(categorias.map((c) => [c.id, c.descricao]));
  const marcas = await listar('arm_marcas', {});
  const mapaMarca = new Map(marcas.map((m) => [m.id, m.descricao]));
  const familias = await listar('arm_familias', {});
  const mapaFamilia = new Map(familias.map((f) => [f.id, f.descricao]));
  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  const mapaLoja = new Map(lojas.map((l) => [l.id, l.nome]));

  // produtos das vendas sem vínculo de estoque (não vieram no inner join)
  const comVinculo = new Set(vinculos.map((v) => `${v.loja_id}|${v.produto_id}`));
  const faltando = [];
  const vistos = new Set();
  for (const v of vendas) {
    const chave = `${v.loja_id}|${v.produto_id}`;
    if (!comVinculo.has(chave) && !vistos.has(v.produto_id)) {
      vistos.add(v.produto_id);
      faltando.push(v.produto_id);
    }
  }
  const mapaProduto = new Map();
  for (const v of vinculos) {
    mapaProduto.set(v.produto_id, v.produtos);
  }
  for (let i = 0; i < faltando.length; i += 500) {
    const loteIds = faltando.slice(i, i + 500);
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await sb.from('produtos')
      .select('id, sku, descricao, unidade, categoria_id, marca_id, familia_id').in('id', loteIds);
    if (error) throw new Error(error.message);
    for (const p of data || []) mapaProduto.set(p.id, p);
  }

  return { vendas, vinculos, mapaCategoria, mapaMarca, mapaFamilia, mapaLoja, mapaProduto };
}

// ------------------------------------------- análise (mesmas regras do relatório)
// Exclusões (08/12/2026, a pedido do usuário): SKUs 100255 (PEIXE CARA/TILAPIA KG)
// e 100104 (BANANA PRATA KG); e todos os produtos da categoria HORTIFRUTI.
// (Antes, 08/12 de manhã, a exclusão era só o trio HORTIFRUTI + marca
// CAMPO OURO VERDE + família CONSIGNADOS; o usuário ampliou para a
// categoria inteira.)
const EXCLUIR_SKUS = new Set(['100255', '100104']);

function excluidoRegra(p) {
  if (EXCLUIR_SKUS.has(p.sku)) return true;
  return p.categoria === 'HORTIFRUTI';
}

function cobertura(estoque, mediaDiaria) {
  if (!(mediaDiaria > 0)) return null;
  return estoque / mediaDiaria;
}

function statusCob(cob) {
  if (cob === null || cob === undefined) return 'SEM VENDA';
  if (cob < 0) return 'RUPTURA';
  if (cob < 7) return 'CRÍTICO';
  if (cob < 15) return 'BAIXO';
  if (cob <= 45) return 'OK';
  return 'EXCESSO';
}

function qtdCompra(estoque, mediaDiaria, unidade) {
  const alvo = mediaDiaria * 5 - estoque;
  if (alvo <= 0) return 0;
  if (unidade === 'UN') return Math.ceil(alvo);
  return Math.round(alvo * 1000) / 1000;
}

function analisarGiro(dados, meses) {
  const { vendas, vinculos, mapaCategoria, mapaMarca, mapaFamilia, mapaLoja, mapaProduto } = dados;
  const nMeses = meses.length;
  const dias = nMeses * 30;

  // agrega vendas por (loja, produto)
  const porChave = new Map();
  for (const v of vendas) {
    const chave = `${v.loja_id}|${v.produto_id}`;
    let agg = porChave.get(chave);
    if (!agg) {
      agg = { loja_id: v.loja_id, produto_id: v.produto_id, qtd3m: 0, venda3m: 0 };
      porChave.set(chave, agg);
    }
    agg.qtd3m += Number(v.quantidade) || 0;
    agg.venda3m += Number(v.valor_venda) || 0;
  }

  // estoque por (loja, produto)
  const estoquePorChave = new Map();
  for (const v of vinculos) {
    estoquePorChave.set(`${v.loja_id}|${v.produto_id}`, {
      estoque: Number(v.estoque) || 0,
      preco_online: v.preco_online == null ? null : Number(v.preco_online),
      custo_reposicao: v.custo_reposicao == null ? null : Number(v.custo_reposicao),
    });
  }

  // monta produtos
  const prod = new Map();
  for (const agg of porChave.values()) {
    const info = mapaProduto.get(agg.produto_id);
    if (!info) continue;
    let p = prod.get(info.sku);
    if (!p) {
      p = {
        sku: info.sku, descricao: info.descricao, unidade: info.unidade,
        categoria: mapaCategoria.get(info.categoria_id) || 'SEM CATEGORIA',
        marca: mapaMarca.get(info.marca_id) || null,
        familia: mapaFamilia.get(info.familia_id) || null,
        qtd3m: 0, venda3m: 0, estoque_total: 0, lojas: {},
      };
      prod.set(info.sku, p);
    }
    const est = estoquePorChave.get(`${agg.loja_id}|${agg.produto_id}`);
    const estoque = est ? est.estoque : 0;
    const lojaNome = mapaLoja.get(agg.loja_id) || agg.loja_id;
    p.qtd3m += agg.qtd3m;
    p.venda3m += agg.venda3m;
    p.estoque_total += estoque;
    p.lojas[lojaNome] = {
      qtd3m: agg.qtd3m, venda3m: agg.venda3m, estoque,
      sem_vinculo: !est,
      preco_online: est ? est.preco_online : null,
      custo_reposicao: est ? est.custo_reposicao : null,
      media_mensal: agg.qtd3m / nMeses,
      media_diaria: agg.qtd3m / dias,
    };
  }

  for (const p of prod.values()) {
    p.media_mensal = p.qtd3m / nMeses;
    p.media_diaria = p.qtd3m / dias;
    p.cobertura = cobertura(p.estoque_total, p.media_diaria);
    p.status_geral = statusCob(p.cobertura);
    for (const lj of Object.values(p.lojas)) {
      lj.cobertura = cobertura(lj.estoque, lj.media_diaria);
      lj.status = statusCob(lj.cobertura);
    }
  }

  // top 10 por categoria (por quantidade vendida), sem itens de taxa/ajuste
  // e sem os produtos excluídos pela regra de 08/12/2026
  const excluidosRegra = [];
  const porCat = new Map();
  for (const p of prod.values()) {
    if (excluidoRegra(p)) {
      excluidosRegra.push({
        sku: p.sku,
        descricao: p.descricao,
        qtd3m: p.qtd3m,
        motivo: EXCLUIR_SKUS.has(p.sku) ? 'SKU excluído' : 'Categoria HORTIFRUTI',
      });
      continue;
    }
    if (!(p.qtd3m > 0)) continue;
    if (String(p.descricao || '').trim().toUpperCase().startsWith('TX ')) continue;
    if (!porCat.has(p.categoria)) porCat.set(p.categoria, []);
    porCat.get(p.categoria).push(p);
  }
  const top10 = new Map();
  const universo = [];
  for (const [cat, lista] of porCat) {
    lista.sort((x, y) => (y.qtd3m - x.qtd3m) || (x.sku < y.sku ? -1 : 1));
    const top = lista.slice(0, 10);
    top10.set(cat, top);
    universo.push(...top);
  }

  // compras: cobertura < 5 dias
  const compras = [];
  for (const p of universo) {
    for (const [loja, lj] of Object.entries(p.lojas)) {
      if (!(lj.media_diaria > 0)) continue;
      if (lj.cobertura === null || lj.cobertura >= 5) continue;
      const q = qtdCompra(lj.estoque, lj.media_diaria, p.unidade);
      let custo = null;
      if (lj.custo_reposicao != null && lj.custo_reposicao > 0) custo = lj.custo_reposicao;
      else if (lj.preco_online != null && lj.preco_online > 0) custo = lj.preco_online;
      compras.push({
        sku: p.sku, descricao: p.descricao, unidade: p.unidade,
        categoria: p.categoria, loja, estoque: lj.estoque,
        media_mensal: lj.media_mensal, media_diaria: lj.media_diaria,
        cobertura: lj.cobertura, status: lj.status, qtd_sugerida: q,
        custo_unit: custo, valor_compra: custo ? q * custo : null,
        sem_vinculo: lj.sem_vinculo,
      });
    }
  }
  compras.sort((a, b) => ((b.valor_compra || 0) - (a.valor_compra || 0))
    || (a.cobertura - b.cobertura));

  // transferências: origem EXCESSO (>45d) -> destino < 5 dias
  const transferencias = [];
  for (const p of universo) {
    const entradas = Object.entries(p.lojas);
    const destinos = entradas.filter(([, lj]) => lj.media_diaria > 0
      && lj.cobertura !== null && lj.cobertura < 5);
    const origens = entradas.filter(([, lj]) => lj.media_diaria > 0
      && lj.cobertura !== null && lj.cobertura > 45);
    for (const [dn, d] of destinos) {
      for (const [on, o] of origens) {
        if (dn === on) continue;
        const need = d.media_diaria * 5 - d.estoque;
        const surplus = o.estoque - o.media_diaria * 30;
        let q = Math.min(need, surplus);
        if (q <= 0) continue;
        if (p.unidade === 'UN') {
          q = Math.floor(q);
          if (q <= 0) continue;
        } else {
          q = Math.round(q * 1000) / 1000;
        }
        let preco = d.preco_online || o.preco_online || null;
        if (preco !== null && preco <= 0) preco = null;
        transferencias.push({
          sku: p.sku, descricao: p.descricao, unidade: p.unidade,
          categoria: p.categoria, origem: on, destino: dn,
          estoque_origem: o.estoque, cobertura_origem: o.cobertura,
          estoque_destino: d.estoque, cobertura_destino: d.cobertura,
          qtd: q, preco_online: preco, valor: preco ? q * preco : null,
        });
      }
    }
  }
  transferencias.sort((a, b) => ((b.valor || 0) - (a.valor || 0))
    || (a.cobertura_destino - b.cobertura_destino));

  // resumo por loja
  const resumoLoja = {};
  for (const loja of [...mapaLoja.values()].sort()) {
    const itens = compras.filter((c) => c.loja === loja);
    const tin = transferencias.filter((t) => t.destino === loja);
    const tout = transferencias.filter((t) => t.origem === loja);
    let venda3m = 0; let qtd3m = 0; let estoqueTotal = 0; let valorEstoque = 0;
    let criticos = 0; let baixos = 0; let excessos = 0;
    for (const p of universo) {
      const lj = p.lojas[loja];
      if (!lj) continue;
      venda3m += lj.venda3m; qtd3m += lj.qtd3m; estoqueTotal += lj.estoque;
      valorEstoque += lj.estoque * (lj.custo_reposicao || 0);
      if (lj.status === 'CRÍTICO' || lj.status === 'RUPTURA') criticos += 1;
      if (lj.status === 'BAIXO') baixos += 1;
      if (lj.status === 'EXCESSO') excessos += 1;
    }
    resumoLoja[loja] = {
      venda3m, qtd3m, estoque_total: estoqueTotal,
      valor_estoque_custo: valorEstoque, criticos, baixos, excessos,
      n_compras: itens.length,
      valor_compras: itens.reduce((s, c) => s + (c.valor_compra || 0), 0),
      n_transf_in: tin.length,
      valor_transf_in: tin.reduce((s, t) => s + (t.valor || 0), 0),
      n_transf_out: tout.length,
      valor_transf_out: tout.reduce((s, t) => s + (t.valor || 0), 0),
    };
  }

  // resumo por categoria
  const resumoCategoria = [...porCat.entries()]
    .sort(([, a], [, b]) => b.reduce((s, p) => s + p.qtd3m, 0) - a.reduce((s, p) => s + p.qtd3m, 0))
    .map(([categoria, lista]) => {
      const top = top10.get(categoria);
      return {
        categoria,
        n_produtos_venda: lista.length,
        qtd3m: lista.reduce((s, p) => s + p.qtd3m, 0),
        venda3m: lista.reduce((s, p) => s + p.venda3m, 0),
        estoque_top10: top.reduce((s, p) => s + p.estoque_total, 0),
        qtd3m_top10: top.reduce((s, p) => s + p.qtd3m, 0),
        top10: top.map((p) => ({
          sku: p.sku, descricao: p.descricao, unidade: p.unidade,
          qtd3m: p.qtd3m, venda3m: p.venda3m, media_mensal: p.media_mensal,
          estoque_total: p.estoque_total, cobertura: p.cobertura,
          status_geral: p.status_geral,
          criticos: Object.values(p.lojas).filter((lj) => lj.status === 'CRÍTICO'
            || lj.status === 'RUPTURA').length,
          lojas: p.lojas,
        })),
      };
    });

  return {
    n_categorias_com_venda: porCat.size,
    n_produtos_universo: universo.length,
    n_compras: compras.length,
    valor_compras_total: compras.reduce((s, c) => s + (c.valor_compra || 0), 0),
    n_transferencias: transferencias.length,
    valor_transferencias_total: transferencias.reduce((s, t) => s + (t.valor || 0), 0),
    n_excluidos_regra: excluidosRegra.length,
    excluidos_regra: excluidosRegra,
    top10_compra: compras.slice(0, 10),
    top10_transferencia: transferencias.slice(0, 10),
    todas_compras: compras,
    todas_transferencias: transferencias,
    resumo_loja: resumoLoja,
    resumo_categoria: resumoCategoria,
  };
}

// ------------------------------------------- montagem do HTML do relatório
function lojaCurta(nome) {
  const partes = String(nome || '').split(' - ');
  if (partes.length < 2) return nome;
  const num = partes[0].replace('LOJA ', 'L');
  const cidade = partes.slice(1).join(' - ').toLowerCase()
    .replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  return `${num} - ${cidade}`;
}

function brNum(x, dec = 2) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return Number(x).toLocaleString('pt-BR', {
    minimumFractionDigits: dec, maximumFractionDigits: dec,
  });
}

function brReais(x) {
  if (x === null || x === undefined) return '—';
  return `R$ ${brNum(x, 2)}`;
}

function brCob(c) {
  if (c === null || c === undefined) return '—';
  return `${brNum(c, 1)} d`;
}

function badgeHtml(status) {
  const cores = {
    RUPTURA: '#7f1d1d', 'CRÍTICO': '#dc2626', BAIXO: '#ea580c',
    OK: '#15803d', EXCESSO: '#1d4ed8', 'SEM VENDA': '#64748b',
  };
  const cor = cores[status] || '#64748b';
  return `<span style="display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;`
    + `background:${cor};font-size:11px;font-weight:700">${status}</span>`;
}

function montarHtmlAltoGiro(a, meta) {
  const lojasOrdem = Object.keys(a.resumo_loja).sort();
  const nCrit = a.todas_compras.filter((c) => c.status === 'CRÍTICO'
    || c.status === 'RUPTURA').length;

  // ---------- aba Lojas
  let lojasHtml = `<table><thead><tr><th>Loja</th><th>Venda ${meta.mesesLabel} (R$)</th>`
    + `<th>Qtd vendida</th><th>Estoque top 10 (un)</th><th>Estoque a custo (R$)</th>`
    + `<th>Críticos</th><th>Baixos</th><th>Excesso</th>`
    + `<th>Compras (nº / R$)</th><th>Transf. entrada (nº / R$)</th><th>Transf. saída (nº / R$)</th>`
    + `</tr></thead><tbody>`;
  for (const loja of lojasOrdem) {
    const r = a.resumo_loja[loja];
    lojasHtml += `<tr><td><b>${lojaCurta(loja)}</b></td>`
      + `<td class="num">${brReais(r.venda3m)}</td>`
      + `<td class="num">${brNum(r.qtd3m, 0)}</td>`
      + `<td class="num">${brNum(r.estoque_total, 0)}</td>`
      + `<td class="num">${brReais(r.valor_estoque_custo)}</td>`
      + `<td class="num" style="color:#dc2626;font-weight:700">${r.criticos}</td>`
      + `<td class="num" style="color:#ea580c;font-weight:700">${r.baixos}</td>`
      + `<td class="num" style="color:#1d4ed8;font-weight:700">${r.excessos}</td>`
      + `<td class="num">${r.n_compras} / ${brReais(r.valor_compras)}</td>`
      + `<td class="num">${r.n_transf_in} / ${brReais(r.valor_transf_in)}</td>`
      + `<td class="num">${r.n_transf_out} / ${brReais(r.valor_transf_out)}</td></tr>`;
  }
  lojasHtml += `</tbody></table><p class="nota">Venda e estoque acima consideram apenas os produtos `
    + `do universo top 10 por categoria. Críticos = cobertura abaixo de 7 dias (inclui ruptura/estoque negativo). `
    + `Baixos = 7 a 15 dias. Excesso = acima de 45 dias.</p>`;

  for (const loja of lojasOrdem) {
    const itens = a.todas_compras.filter((c) => c.loja === loja).slice(0, 10);
    const tin = a.todas_transferencias.filter((t) => t.destino === loja);
    const tout = a.todas_transferencias.filter((t) => t.origem === loja);
    lojasHtml += `<h3>${lojaCurta(loja)} — maiores necessidades de compra</h3>`;
    if (itens.length) {
      lojasHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
        + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
        + `<th>Qtd sugerida</th><th>Valor compra</th></tr></thead><tbody>`;
      itens.forEach((c, i) => {
        lojasHtml += `<tr><td>${i + 1}</td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
          + `<td class="num">${brNum(c.estoque, 0)}</td><td class="num">${brNum(c.media_mensal, 0)}</td>`
          + `<td class="num">${brCob(c.cobertura)}</td><td>${badgeHtml(c.status)}</td>`
          + `<td class="num">${brNum(c.qtd_sugerida, 0)} ${c.unidade}</td>`
          + `<td class="num">${brReais(c.valor_compra)}</td></tr>`;
      });
      lojasHtml += `</tbody></table>`;
    } else {
      lojasHtml += `<p class="nota">Nenhum produto do top 10 com cobertura abaixo de 5 dias nesta loja.</p>`;
    }
    lojasHtml += `<h3>${lojaCurta(loja)} — transferências</h3>`;
    if (tin.length || tout.length) {
      lojasHtml += `<table><thead><tr><th>Tipo</th><th>SKU</th><th>Produto</th><th>De</th><th>Para</th>`
        + `<th>Qtd</th><th>Valor</th></tr></thead><tbody>`;
      for (const t of tin) {
        lojasHtml += `<tr><td>Receber</td><td>${t.sku}</td><td>${t.descricao}</td>`
          + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
          + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
      }
      for (const t of tout) {
        lojasHtml += `<tr><td>Enviar</td><td>${t.sku}</td><td>${t.descricao}</td>`
          + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
          + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
      }
      lojasHtml += `</tbody></table>`;
    } else {
      lojasHtml += `<p class="nota">Nenhuma transferência sugerida envolvendo esta loja.</p>`;
    }
  }

  // ---------- aba Categorias
  let catHtml = `<table><thead><tr><th>Categoria</th><th>Produtos com venda</th>`
    + `<th>Qtd vendida</th><th>Venda (R$)</th><th>Qtd top 10</th>`
    + `<th>Estoque top 10</th></tr></thead><tbody>`;
  for (const c of a.resumo_categoria) {
    catHtml += `<tr><td><b>${c.categoria}</b></td><td class="num">${c.n_produtos_venda}</td>`
      + `<td class="num">${brNum(c.qtd3m, 0)}</td><td class="num">${brReais(c.venda3m)}</td>`
      + `<td class="num">${brNum(c.qtd3m_top10, 0)}</td><td class="num">${brNum(c.estoque_top10, 0)}</td></tr>`;
  }
  catHtml += `</tbody></table>`;
  for (const c of a.resumo_categoria) {
    catHtml += `<h3>${c.categoria} — top 10 mais vendidos</h3>`;
    catHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Un</th>`
      + `<th>Qtd</th><th>Venda (R$)</th><th>Média mensal</th>`
      + `<th>Estoque total</th><th>Cobertura geral</th><th>Status</th><th>Lojas críticas</th></tr></thead><tbody>`;
    c.top10.forEach((p, i) => {
      catHtml += `<tr><td>${i + 1}</td><td>${p.sku}</td><td>${p.descricao}</td><td>${p.unidade}</td>`
        + `<td class="num">${brNum(p.qtd3m, 0)}</td><td class="num">${brReais(p.venda3m)}</td>`
        + `<td class="num">${brNum(p.media_mensal, 0)}</td><td class="num">${brNum(p.estoque_total, 0)}</td>`
        + `<td class="num">${brCob(p.cobertura)}</td><td>${badgeHtml(p.status_geral)}</td>`
        + `<td class="num">${p.criticos} de 4</td></tr>`;
    });
    catHtml += `</tbody></table>`;
    catHtml += `<details><summary>Ver cobertura por loja dos 10 produtos</summary>`;
    catHtml += `<table><thead><tr><th>SKU</th><th>Produto</th><th>Loja</th>`
      + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th></tr></thead><tbody>`;
    for (const p of c.top10) {
      for (const loja of lojasOrdem) {
        const lj = p.lojas[loja];
        if (!lj) {
          catHtml += `<tr><td>${p.sku}</td><td>${p.descricao}</td><td>${lojaCurta(loja)}</td>`
            + `<td class="num">—</td><td class="num">—</td><td class="num">—</td><td>sem venda no período</td></tr>`;
          continue;
        }
        const extra = lj.sem_vinculo ? ' (sem vínculo)' : '';
        catHtml += `<tr><td>${p.sku}</td><td>${p.descricao}</td><td>${lojaCurta(loja)}${extra}</td>`
          + `<td class="num">${brNum(lj.estoque, 0)}</td><td class="num">${brNum(lj.media_mensal, 0)}</td>`
          + `<td class="num">${brCob(lj.cobertura)}</td><td>${badgeHtml(lj.status)}</td></tr>`;
      }
    }
    catHtml += `</tbody></table></details>`;
  }

  // ---------- aba TOP 10 Compra
  let compraHtml = `<p class="nota">Critério: produtos do top 10 por categoria com cobertura abaixo de 5 dias. `
    + `Quantidade sugerida = o necessário para chegar a 5 dias de cobertura. Valor = quantidade × custo de reposição `
    + `(quando o custo é inválido, usa o preço on-line; sem custo válido o valor fica em branco). `
    + `Total de candidatos: <b>${a.n_compras}</b>, somando <b>${brReais(a.valor_compras_total)}</b> em compras sugeridas.</p>`;
  compraHtml += `<h3>TOP 10 — comprar (por valor)</h3>`;
  compraHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th><th>Loja</th>`
    + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
    + `<th>Qtd sugerida</th><th>Custo unit. (R$)</th><th>Valor compra (R$)</th></tr></thead><tbody>`;
  a.top10_compra.forEach((c, i) => {
    compraHtml += `<tr><td><b>${i + 1}</b></td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
      + `<td>${lojaCurta(c.loja)}</td><td class="num">${brNum(c.estoque, 0)}</td>`
      + `<td class="num">${brNum(c.media_mensal, 0)}</td><td class="num">${brCob(c.cobertura)}</td>`
      + `<td>${badgeHtml(c.status)}</td><td class="num"><b>${brNum(c.qtd_sugerida, 0)} ${c.unidade}</b></td>`
      + `<td class="num">${c.custo_unit ? brNum(c.custo_unit) : '—'}</td>`
      + `<td class="num"><b>${brReais(c.valor_compra)}</b></td></tr>`;
  });
  compraHtml += `</tbody></table>`;
  compraHtml += `<p class="nota">Soma do TOP 10: <b>${brReais(a.top10_compra.reduce((s, c) => s + (c.valor_compra || 0), 0))}</b></p>`;
  compraHtml += `<details><summary>Ver lista completa de compras sugeridas (${a.n_compras} itens)</summary>`;
  compraHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th><th>Loja</th>`
    + `<th>Estoque</th><th>Média mensal</th><th>Cobertura</th><th>Status</th>`
    + `<th>Qtd sugerida</th><th>Valor compra (R$)</th></tr></thead><tbody>`;
  a.todas_compras.forEach((c, i) => {
    compraHtml += `<tr><td>${i + 1}</td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
      + `<td>${lojaCurta(c.loja)}</td><td class="num">${brNum(c.estoque, 0)}</td>`
      + `<td class="num">${brNum(c.media_mensal, 0)}</td><td class="num">${brCob(c.cobertura)}</td>`
      + `<td>${badgeHtml(c.status)}</td><td class="num">${brNum(c.qtd_sugerida, 0)} ${c.unidade}</td>`
      + `<td class="num">${brReais(c.valor_compra)}</td></tr>`;
  });
  compraHtml += `</tbody></table></details>`;

  // ---------- aba TOP 10 Transferência
  let transfHtml = `<p class="nota">Critério: produto do top 10 por categoria com uma loja em situação crítica `
    + `(cobertura abaixo de 5 dias) e outra com excesso (acima de 45 dias). Quantidade = o menor entre `
    + `o necessário para a loja destino chegar a 5 dias e o excedente da loja origem acima de 30 dias. `
    + `Total de oportunidades: <b>${a.n_transferencias}</b>, somando <b>${brReais(a.valor_transferencias_total)}</b> em mercadoria movimentada.</p>`;
  transfHtml += `<h3>TOP 10 — transferir (por valor)</h3>`;
  transfHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
    + `<th>De (origem)</th><th>Estoque / cobertura origem</th>`
    + `<th>Para (destino)</th><th>Estoque / cobertura destino</th>`
    + `<th>Qtd</th><th>Valor (R$)</th></tr></thead><tbody>`;
  a.top10_transferencia.forEach((t, i) => {
    transfHtml += `<tr><td><b>${i + 1}</b></td><td>${t.sku}</td><td>${t.descricao}</td><td>${t.categoria}</td>`
      + `<td>${lojaCurta(t.origem)}</td><td class="num">${brNum(t.estoque_origem, 0)} / ${brCob(t.cobertura_origem)}</td>`
      + `<td>${lojaCurta(t.destino)}</td><td class="num">${brNum(t.estoque_destino, 0)} / ${brCob(t.cobertura_destino)}</td>`
      + `<td class="num"><b>${brNum(t.qtd, 0)} ${t.unidade}</b></td><td class="num"><b>${brReais(t.valor)}</b></td></tr>`;
  });
  transfHtml += `</tbody></table>`;
  transfHtml += `<p class="nota">Soma do TOP 10: <b>${brReais(a.top10_transferencia.reduce((s, t) => s + (t.valor || 0), 0))}</b></p>`;
  if (a.todas_transferencias.length > 10) {
    transfHtml += `<details><summary>Ver lista completa de transferências sugeridas (${a.n_transferencias} itens)</summary>`;
    transfHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
      + `<th>De</th><th>Para</th><th>Qtd</th><th>Valor (R$)</th></tr></thead><tbody>`;
    a.todas_transferencias.forEach((t, i) => {
      transfHtml += `<tr><td>${i + 1}</td><td>${t.sku}</td><td>${t.descricao}</td><td>${t.categoria}</td>`
        + `<td>${lojaCurta(t.origem)}</td><td>${lojaCurta(t.destino)}</td>`
        + `<td class="num">${brNum(t.qtd, 0)} ${t.unidade}</td><td class="num">${brReais(t.valor)}</td></tr>`;
    });
    transfHtml += `</tbody></table></details>`;
  }

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Alto Giro — Produtos por Estabelecimento | Claeck Supermercados</title>
<style>
*{box-sizing:border-box} body{font-family:'Segoe UI',system-ui,Arial,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}
header{background:#0b2a4a;color:#fff;padding:26px 32px}
header h1{margin:0;font-size:26px} header p{margin:6px 0 0;color:#cbd5e1;font-size:14px}
.wrap{max-width:1240px;margin:0 auto;padding:20px 16px 48px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.card .k{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.5px}
.card .v{font-size:26px;font-weight:800;margin-top:4px} .card .s{font-size:12px;color:#64748b;margin-top:2px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0}
.tabs button{border:1px solid #cbd5e1;background:#fff;padding:10px 18px;border-radius:8px 8px 0 0;cursor:pointer;font-size:14px;font-weight:600;color:#334155}
.tabs button.ativa{background:#0b2a4a;color:#fff;border-color:#0b2a4a}
.painel{background:#fff;border-radius:0 10px 10px 10px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.painel.oculto{display:none}
h2{font-size:19px;margin:4px 0 12px} h3{font-size:15px;margin:22px 0 8px;color:#0b2a4a}
table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0}
th,td{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#f8fafc;color:#475569;font-size:12px;text-transform:uppercase}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr:hover td{background:#f8fafc}
.nota{font-size:12.5px;color:#64748b;background:#f8fafc;border-left:3px solid #0b2a4a;padding:10px 12px;border-radius:4px}
details{margin:10px 0} summary{cursor:pointer;font-weight:700;color:#0b2a4a;font-size:13px;padding:6px 0}
.metodo{font-size:13px;line-height:1.6}
.metodo li{margin:3px 0}
@media(max-width:760px){.cards{grid-template-columns:1fr 1fr} header h1{font-size:20px}}
</style>
</head>
<body>
<header>
<h1>Alto Giro — Produtos que precisam ser comprados ou transferidos</h1>
<p>Produtos por Estabelecimento &middot; Claeck Supermercados &middot; Vendas de ${meta.mesesLabel} &middot; Estoque atual em ${meta.dataEstoque} &middot; Gerado em ${meta.dataGeracao}</p>
</header>
<div class="wrap">
<div class="cards">
<div class="card"><div class="k">Produtos analisados</div><div class="v">${a.n_produtos_universo}</div><div class="s">top 10 por categoria &middot; ${a.n_categorias_com_venda} categorias com venda</div></div>
<div class="card"><div class="k">Itens em situação crítica</div><div class="v" style="color:#dc2626">${nCrit}</div><div class="s">cobertura abaixo de 7 dias (inclui ruptura)</div></div>
<div class="card"><div class="k">Compras sugeridas</div><div class="v">${a.n_compras}</div><div class="s">${brReais(a.valor_compras_total)} em custo estimado</div></div>
<div class="card"><div class="k">Transferências possíveis</div><div class="v">${a.n_transferencias}</div><div class="s">${brReais(a.valor_transferencias_total)} em mercadoria</div></div>
</div>

<div class="tabs">
<button class="ativa" data-aba="lojas">Lojas</button>
<button data-aba="categorias">Categorias</button>
<button data-aba="compra">TOP 10 Compra</button>
<button data-aba="transferencia">TOP 10 Transferência</button>
<button data-aba="metodo">Metodologia</button>
</div>

<div class="painel" id="painel-lojas">
<h2>Visão por loja</h2>
${lojasHtml}
</div>

<div class="painel oculto" id="painel-categorias">
<h2>Top 10 mais vendidos por categoria</h2>
${catHtml}
</div>

<div class="painel oculto" id="painel-compra">
<h2>TOP 10 — produtos que precisam ser comprados</h2>
${compraHtml}
</div>

<div class="painel oculto" id="painel-transferencia">
<h2>TOP 10 — transferências entre lojas</h2>
${transfHtml}
</div>

<div class="painel oculto" id="painel-metodo">
<h2>Metodologia e leitura do relatório</h2>
<div class="metodo">
<ul>
<li><b>Base de vendas:</b> produto_vendas_mensais, meses de <b>${meta.mesesLabel}</b> (3 meses completos com quantidade e valor).</li>
<li><b>Estoque atual:</b> produto_por_estabelecimento, posição de <b>${meta.dataEstoque}</b>.</li>
<li><b>Venda média mensal</b> = quantidade vendida nos 3 meses ÷ 3. <b>Venda média diária</b> = média mensal ÷ 30.</li>
<li><b>Cobertura (dias)</b> = estoque atual ÷ venda média diária. É o número de dias que o estoque dura no ritmo atual de venda.</li>
<li><b>Classificação:</b> RUPTURA (estoque negativo), CRÍTICO (menos de 7 dias), BAIXO (7 a 15 dias), OK (15 a 45 dias), EXCESSO (mais de 45 dias).</li>
<li><b>Alto giro / top 10:</b> em cada categoria, os 10 produtos com maior quantidade vendida nos 3 meses, somando as 4 lojas. Só eles entram nesta análise (${a.n_produtos_universo} produtos em ${a.n_categorias_com_venda} categorias).</li>
<li><b>Compra sugerida:</b> para produto do top 10 com cobertura abaixo de 5 dias na loja, a quantidade necessária para chegar a 5 dias de cobertura. Valor = quantidade × custo de reposição (se o custo for zero ou inválido, usa o preço on-line; sem custo válido, o valor fica em branco).</li>
<li><b>Transferência sugerida:</b> quando uma loja está crítica (menos de 5 dias) e outra tem excesso (mais de 45 dias) do mesmo produto. Quantidade = o menor entre o necessário para a loja destino chegar a 5 dias e o excedente da origem acima de 30 dias.</li>
<li><b>Exclusões aplicadas (08/12/2026, a pedido do usuário):</b> ${a.n_excluidos_regra} produtos fora do relatório — PEIXE CARA/TILAPIA KG (SKU 100255), BANANA PRATA KG (SKU 100104) e todos os produtos da categoria HORTIFRUTI. Eles não entram no top 10, nas compras nem nas transferências.</li>
<li><b>Observações:</b> itens de taxa/ajuste (descrição começando com “TX ”, ex.: TX OUTROS) são excluídos da análise — não são produtos compráveis.</li>
</ul>
</div>
</div>
</div>
<script>
for (const b of document.querySelectorAll('.tabs button')) {
  b.addEventListener('click', () => {
    for (const b2 of document.querySelectorAll('.tabs button')) b2.classList.toggle('ativa', b2 === b);
    for (const p of document.querySelectorAll('.painel')) p.classList.add('oculto');
    document.getElementById('painel-' + b.dataset.aba).classList.remove('oculto');
  });
}
</script>
</body>
</html>`;
}

// ------------------------------------------- Análise Geral
function brPct(x) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '—';
  return `${(Number(x) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function brDataCurta(iso) {
  if (!iso) return '—';
  const s = String(iso).slice(0, 10);
  const partes = s.split('-');
  if (partes.length !== 3) return s;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function prioridadeHtml(p) {
  const cores = { P0: '#7f1d1d', P1: '#ea580c', P2: '#1d4ed8' };
  const cor = cores[p] || '#64748b';
  return `<span style="display:inline-block;padding:2px 8px;border-radius:10px;color:#fff;`
    + `background:${cor};font-size:11px;font-weight:700">${p}</span>`;
}

function montarHtmlAnaliseGeral(d, meta) {
  const p = d.panorama;
  const ep = d.estoque_preco;
  const eg = d.estoque_giro;
  const v = d.vendas;
  const cad = d.cadastros;
  const pr = d.preco;
  const co = d.compras;
  const fi = d.fiscal;
  const ea = d.encartes_auditoria;
  const ag = d.agregados;

  // ---------- aba Resumo
  let resumoHtml = `<p class="nota">${d.descricao} Posição dos dados: <b>${d.data_posicao}</b>. `
    + `Relatório gerado em ${meta.dataGeracao}.</p>`;
  resumoHtml += `<table><thead><tr><th>Indicador</th><th>Valor</th><th>Leitura</th></tr></thead><tbody>`;
  const linhasResumo = [
    ['Produtos cadastrados', brNum(p.produtos, 0), 'só ' + brNum(p.produtos_ativos, 0) + ' ativos'],
    ['Vínculos produto × loja', brNum(p.ppe_links, 0), '4 lojas'],
    ['Estoque a custo', brReais(p.valor_estoque_custo), 'posição ' + d.data_posicao],
    ['Estoque a preço de venda', brReais(p.valor_estoque_venda), 'margem média de ' + brPct(ep.margem_media_estoque)],
    ['Vendas set–nov/2026', brReais(p.vendas_set_nov), 'lucro ' + brReais(p.lucro_set_nov) + ' (25,8%)'],
    ['Links vendendo abaixo do custo', brNum(ep.prejuizo.links, 0), 'só ' + ep.correcoes.length + ' com estoque — perda de ' + brReais(ep.prejuizo.perda_estoque)],
    ['Links com estoque negativo', brNum(ep.estoque_negativo.links, 0), brNum(ep.estoque_negativo.unidades, 0) + ' unidades negativas'],
    ['Estoque parado (sem venda em 3 meses)', brReais(eg.parado.valor_custo), brNum(eg.parado.links, 0) + ' vínculos'],
    ['Ruptura (vendeu no trimestre, estoque ≤ 0)', brNum(eg.ruptura.links, 0), brReais(eg.ruptura.venda_3m) + ' vendidos em 3 meses'],
    ['Cobertura acima de 180 dias', brReais(eg.cobertura_excesso.valor_custo), brNum(eg.cobertura_excesso.links, 0) + ' vínculos'],
    ['SKUs com preço divergente entre lojas', brNum(ep.divergencia_preco.skus, 0), 'diferença de 15% ou mais'],
    ['Fornecedores sem CNPJ', brNum(cad.fornecedores.sem_cnpj, 0), 'de ' + brNum(cad.fornecedores.total, 0)],
    ['XMLs sem manifestação', brNum(fi.xml.sem_manifestacao, 0), 'de ' + brNum(fi.xml.n, 0) + ' baixados em nov/2026'],
    ['CEST vencidos', brNum(fi.cest.vencidos, 0), 'de ' + brNum(fi.cest.n, 0)],
  ];
  for (const [k, val, leitura] of linhasResumo) {
    resumoHtml += `<tr><td><b>${k}</b></td><td class="num">${val}</td><td>${leitura}</td></tr>`;
  }
  resumoHtml += `</tbody></table>`;
  resumoHtml += `<h3>Conclusão geral</h3><p class="metodo">O grosso dos dados está consistente — margem média do estoque em 34,9%, `
    + `a maior parte dos vínculos com margem acima de 30% e sem duplicatas de SKU ou EAN. Os problemas que valem dinheiro são poucos e localizados: `
    + `8 itens com estoque vendendo abaixo do custo, 134 vínculos com preço zero e estoque, e 3.661 SKUs com preço divergente entre lojas. `
    + `Os maiores valores parados estão no estoque sem giro (R$ 644.672,39) e na cobertura excessiva (R$ 1.123.197,35). `
    + `O estoque negativo (2.356 vínculos) é em grande parte erro de baixa — taxas e pesagem de frescos. `
    + `Na parte de dados, o ponto mais urgente é o agregado de vendas desatualizado desde 06/12, que deixa a aba Vendas e a visão de ruptura com estoque velho.</p>`;

  // ---------- aba Estoque e Preço
  let precoHtml = `<h3>Margem praticada por faixa (preço on-line × custo de reposição)</h3>`;
  precoHtml += `<table><thead><tr><th>Faixa de margem</th><th>Vínculos</th><th>Valor do estoque a custo</th></tr></thead><tbody>`;
  for (const fx of ep.faixas_margem) {
    precoHtml += `<tr><td><b>${fx.faixa}</b></td><td class="num">${brNum(fx.links, 0)}</td>`
      + `<td class="num">${brReais(fx.valor_estoque_custo)}</td></tr>`;
  }
  precoHtml += `</tbody></table><p class="nota">Margem = (preço − custo) ÷ preço. A faixa “sem preço/custo” tem ${brNum(
    (ep.faixas_margem.find((x) => x.faixa === 'sem preco/custo') || {}).links || 0, 0)} vínculos sem preço ou custo válido.</p>`;

  precoHtml += `<h3>Prejuízo — vendendo abaixo do custo de reposição</h3>`;
  precoHtml += `<p class="nota">${brNum(ep.prejuizo.links, 0)} vínculos (${brNum(ep.prejuizo.skus, 0)} SKUs) com preço abaixo do custo. `
    + `Contra o custo da última compra são ${brNum(ep.prejuizo.links_vs_ultimo_custo, 0)} vínculos. `
    + `Só ${ep.correcoes.length} têm estoque positivo, somando ${brNum(ep.prejuizo.unidades_com_estoque, 0)} unidades e perda de ${brReais(ep.prejuizo.perda_estoque)} se vendidos ao preço atual.</p>`;
  precoHtml += `<table><thead><tr><th>Loja</th><th>SKU</th><th>Produto</th><th>Categoria</th>`
    + `<th>Custo reposição</th><th>Preço on-line</th><th>Estoque</th><th>Perda no estoque</th>`
    + `<th>Preço sugerido</th><th>Base da sugestão</th></tr></thead><tbody>`;
  for (const c of ep.correcoes) {
    precoHtml += `<tr><td>${lojaCurta(c.loja)}</td><td>${c.sku}</td><td>${c.descricao}</td><td>${c.categoria}</td>`
      + `<td class="num">${brReais(c.custo_reposicao)}</td><td class="num">${brReais(c.preco_online)}</td>`
      + `<td class="num">${brNum(c.estoque, 0)}</td><td class="num" style="color:#dc2626;font-weight:700">${brReais(c.perda_estoque)}</td>`
      + `<td class="num"><b>${brReais(c.preco_sugerido)}</b></td><td>${c.fonte_sugestao}</td></tr>`;
  }
  precoHtml += `</tbody></table><p class="nota">Preço sugerido = custo de reposição com o markup da margem alvo do relatório de Análise de Preço `
    + `(quando existe) ou com o markup mediano da categoria, arredondado para ,99. A linguiça calabresa 100207 precisa ter o custo conferido antes — `
    + `R$ 43,11/kg parece alto para o produto. Os itens de uso interno (UC) não devem ter preço de venda.</p>`;

  precoHtml += `<h3>Estoque negativo — top 50</h3>`;
  precoHtml += `<p class="nota">${brNum(ep.estoque_negativo.links, 0)} vínculos (${brNum(ep.estoque_negativo.skus, 0)} SKUs) com estoque negativo, `
    + `totalizando ${brNum(ep.estoque_negativo.unidades, 0)} unidades. Quase metade das unidades são taxas (TX OUTROS e TAXA DE ENTREGA), `
    + `que não deveriam passar pelo controle de estoque. O restante é produto de verdade, liderado por frescos.</p>`;
  precoHtml += `<table><thead><tr><th>Loja</th><th>SKU</th><th>Produto</th><th>Estoque</th><th>Preço</th><th>Custo</th></tr></thead><tbody>`;
  for (const n of ep.estoque_negativo.top) {
    precoHtml += `<tr><td>${lojaCurta(n.loja)}</td><td>${n.sku}</td><td>${n.descricao}</td>`
      + `<td class="num" style="color:#dc2626;font-weight:700">${brNum(n.estoque, 0)}</td>`
      + `<td class="num">${brReais(n.preco_online)}</td><td class="num">${brReais(n.custo_reposicao)}</td></tr>`;
  }
  precoHtml += `</tbody></table>`;

  precoHtml += `<h3>Preço e custo zerados com estoque</h3>`;
  precoHtml += `<table><thead><tr><th>Situação</th><th>Vínculos</th><th>Unidades</th><th>Valor a custo</th></tr></thead><tbody>`
    + `<tr><td><b>Preço zero com estoque</b></td><td class="num">${brNum(ep.preco_zero_estoque.links, 0)}</td>`
    + `<td class="num">${brNum(ep.preco_zero_estoque.unidades, 0)}</td><td class="num">${brReais(ep.preco_zero_estoque.valor_custo)}</td></tr>`
    + `<tr><td><b>Custo zero com estoque</b></td><td class="num">${brNum(ep.custo_zero_estoque.links, 0)}</td>`
    + `<td class="num">${brNum(ep.custo_zero_estoque.unidades, 0)}</td><td class="num">—</td></tr>`
    + `</tbody></table>`;

  precoHtml += `<h3>Preço divergente entre lojas — top 30</h3>`;
  precoHtml += `<p class="nota">${brNum(ep.divergencia_preco.skus, 0)} SKUs com diferença de 15% ou mais entre o menor e o maior preço nas 4 lojas. `
    + `Os maiores casos parecem erro de cadastro.</p>`;
  precoHtml += `<table><thead><tr><th>SKU</th><th>Produto</th><th>Menor preço</th><th>Maior preço</th><th>Maior ÷ menor</th><th>Unidades</th></tr></thead><tbody>`;
  for (const dv of ep.divergencia_preco.top) {
    precoHtml += `<tr><td>${dv.sku}</td><td>${dv.descricao}</td>`
      + `<td class="num">${brReais(dv.menor)}</td><td class="num">${brReais(dv.maior)}</td>`
      + `<td class="num" style="color:#dc2626;font-weight:700">${brNum(dv.razao, 2)}×</td>`
      + `<td class="num">${brNum(dv.unidades, 0)}</td></tr>`;
  }
  precoHtml += `</tbody></table>`;

  precoHtml += `<h3>Margem média por categoria</h3>`;
  precoHtml += `<table><thead><tr><th>Categoria</th><th>Vínculos</th><th>Com prejuízo</th><th>Margem média</th><th>Estoque a custo</th></tr></thead><tbody>`;
  for (const ct of ep.por_categoria) {
    precoHtml += `<tr><td><b>${ct.categoria}</b></td><td class="num">${brNum(ct.links, 0)}</td>`
      + `<td class="num" style="color:${ct.links_prejuizo > 0 ? '#dc2626' : 'inherit'};font-weight:700">${brNum(ct.links_prejuizo, 0)}</td>`
      + `<td class="num">${brPct(ct.margem_media)}</td><td class="num">${brReais(ct.valor_estoque_custo)}</td></tr>`;
  }
  precoHtml += `</tbody></table><p class="nota">A categoria LOJA tem margem média negativa por ser formada por itens de uso interno (UC) e taxas, `
    + `que não têm preço de venda real — não é um problema de preço, e sim de classificação.</p>`;

  // ---------- aba Giro
  let giroHtml = `<h3>Estoque parado — sem venda em set–nov/2026 (top 50 por valor)</h3>`;
  giroHtml += `<p class="nota">${brNum(eg.parado.links, 0)} vínculos (${brNum(eg.parado.skus, 0)} SKUs) com estoque positivo e nenhuma venda nos últimos 3 meses, `
    + `somando ${brReais(eg.parado.valor_custo)} a custo. Os dois maiores pedem investigação, não baixa direta: o dianteiro bovino vendia ~400 kg/mês até agosto e zerou em setembro, `
    + `mas continuou sendo comprado; a cerveja Bohemia vendeu até agosto e parou, com ~6.860 unidades paradas. Pode ser venda registrada em outro SKU.</p>`;
  giroHtml += `<table><thead><tr><th>Loja</th><th>SKU</th><th>Produto</th><th>Estoque</th><th>Custo</th><th>Valor a custo</th></tr></thead><tbody>`;
  for (const it of eg.parado.top) {
    giroHtml += `<tr><td>${lojaCurta(it.loja)}</td><td>${it.sku}</td><td>${it.descricao}</td>`
      + `<td class="num">${brNum(it.estoque, 0)}</td><td class="num">${brReais(it.custo_reposicao)}</td>`
      + `<td class="num"><b>${brReais(it.valor_custo)}</b></td></tr>`;
  }
  giroHtml += `</tbody></table>`;

  giroHtml += `<h3>Ruptura — vendeu no trimestre, estoque zerado ou negativo (top 30 por venda)</h3>`;
  giroHtml += `<p class="nota">${brNum(eg.ruptura.links, 0)} vínculos (${brNum(eg.ruptura.skus, 0)} SKUs) venderam ${brNum(eg.ruptura.qtd_3m, 0)} unidades `
    + `(${brReais(eg.ruptura.venda_3m)}) no trimestre e estavam com estoque ≤ 0 em ${d.data_posicao}. O topo é peixe, feijão, ovos, café e carnes — `
    + `quase todos com estoque negativo, ou seja, o mesmo problema de baixa/pesagem do estoque negativo.</p>`;
  giroHtml += `<table><thead><tr><th>Loja</th><th>SKU</th><th>Produto</th><th>Qtd vendida 3m</th><th>Venda 3m</th><th>Estoque</th></tr></thead><tbody>`;
  for (const it of eg.ruptura.top) {
    giroHtml += `<tr><td>${lojaCurta(it.loja)}</td><td>${it.sku}</td><td>${it.descricao}</td>`
      + `<td class="num">${brNum(it.qtd_3m, 0)}</td><td class="num">${brReais(it.venda_3m)}</td>`
      + `<td class="num" style="color:#dc2626;font-weight:700">${brNum(it.estoque, 0)}</td></tr>`;
  }
  giroHtml += `</tbody></table>`;
  giroHtml += `<h3>Situação de estoque (visão vw_ruptura_loja)</h3>`;
  giroHtml += `<table><thead><tr><th>Situação</th><th>Vínculos</th></tr></thead><tbody>`;
  for (const s of eg.ruptura_view) {
    giroHtml += `<tr><td><b>${s.situacao}</b></td><td class="num">${brNum(s.n, 0)}</td></tr>`;
  }
  giroHtml += `</tbody></table><p class="nota">A visão é calculada sobre o agregado de vendas, atualizado por último em 06/12/2026 — `
    + `os números podem divergir do estoque atual.</p>`;

  giroHtml += `<h3>Cobertura acima de 180 dias — top 30 por valor</h3>`;
  giroHtml += `<p class="nota">${brNum(eg.cobertura_excesso.links, 0)} vínculos com mais de 180 dias de estoque e valor acima de R$ 100, `
    + `somando ${brReais(eg.cobertura_excesso.valor_custo)} a custo. Sugestão: suspender a compra desses itens até girar.</p>`;
  giroHtml += `<table><thead><tr><th>Loja</th><th>SKU</th><th>Produto</th><th>Estoque</th><th>Qtd vendida 3m</th><th>Dias de cobertura</th><th>Valor a custo</th></tr></thead><tbody>`;
  for (const it of eg.cobertura_excesso.top) {
    giroHtml += `<tr><td>${lojaCurta(it.loja)}</td><td>${it.sku}</td><td>${it.descricao}</td>`
      + `<td class="num">${brNum(it.estoque, 0)}</td><td class="num">${brNum(it.qtd_3m, 0)}</td>`
      + `<td class="num">${brNum(it.dias_cobertura, 0)}</td><td class="num"><b>${brReais(it.valor_custo)}</b></td></tr>`;
  }
  giroHtml += `</tbody></table>`;

  // ---------- aba Vendas
  let vendasHtml = `<p class="nota">Valores em reais e lucro só existem de <b>setembro a novembro de 2026</b> — janeiro a agosto só tem quantidade, `
    + `e dezembro está parcial. Por isso os totais em reais abaixo cobrem apenas set–nov.</p>`;
  vendasHtml += `<table><thead><tr><th>Mês</th><th>Linhas</th><th>Quantidade</th><th>Venda (R$)</th><th>Lucro (R$)</th><th>Margem</th></tr></thead><tbody>`;
  const NOME_MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  for (const m of v.por_mes) {
    const margem = (m.venda && m.lucro) ? (m.lucro / m.venda) : null;
    vendasHtml += `<tr><td><b>${NOME_MES_CURTO[m.mes - 1]}/${m.ano}</b></td><td class="num">${brNum(m.linhas, 0)}</td>`
      + `<td class="num">${brNum(m.qtd, 0)}</td><td class="num">${brReais(m.venda)}</td>`
      + `<td class="num">${brReais(m.lucro)}</td><td class="num">${brPct(margem)}</td></tr>`;
  }
  vendasHtml += `</tbody></table>`;
  vendasHtml += `<p class="nota">Total set–nov: ${brReais(v.venda_total_set_nov)} vendidos, ${brReais(v.lucro_total_set_nov)} de lucro (25,8%). `
    + `${brNum(v.lucro_negativo, 0)} linhas com lucro negativo no trimestre; ${brNum(v.sem_ppe, 0)} linhas de venda sem vínculo em Produtos por Estabelecimento; `
    + `nenhuma linha órfã de produto e nenhuma quantidade negativa.</p>`;
  vendasHtml += `<h3>Top 15 produtos por venda (set–nov/2026)</h3>`;
  vendasHtml += `<table><thead><tr><th>#</th><th>SKU</th><th>Produto</th><th>Qtd</th><th>Venda (R$)</th><th>Lucro (R$)</th><th>Margem</th></tr></thead><tbody>`;
  v.top_produtos.forEach((tp, i) => {
    const margem = (tp.venda && tp.lucro) ? (tp.lucro / tp.venda) : null;
    vendasHtml += `<tr><td>${i + 1}</td><td>${tp.sku}</td><td>${tp.descricao}</td>`
      + `<td class="num">${brNum(tp.qtd, 0)}</td><td class="num">${brReais(tp.venda)}</td>`
      + `<td class="num">${brReais(tp.lucro)}</td><td class="num">${brPct(margem)}</td></tr>`;
  });
  vendasHtml += `</tbody></table>`;

  // ---------- aba Cadastros
  const prd = cad.produtos;
  let cadHtml = `<h3>Produtos</h3>`;
  cadHtml += `<table><thead><tr><th>Indicador</th><th>Quantidade</th><th>Leitura</th></tr></thead><tbody>`;
  const linhasCad = [
    ['Produtos cadastrados', brNum(prd.total, 0), ''],
    ['Ativos', brNum(prd.ativos, 0), brPct(prd.ativos / prd.total) + ' da base'],
    ['Inativos', brNum(prd.inativos, 0), brPct(prd.inativos / prd.total) + ' da base'],
    ['Sem categoria / subcategoria / família', brNum(prd.sem_categoria, 0), 'os mesmos 184 produtos'],
    ['Sem marca', brNum(prd.sem_marca, 0), ''],
    ['Sem EAN', brNum(prd.sem_ean, 0), 'EAN 100% preenchido, sem duplicata'],
    ['SKU duplicado', brNum(prd.sku_duplicado, 0), ''],
    ['Sem vínculo em Produtos por Estabelecimento', brNum(prd.sem_ppe, 0), ''],
    ['Sem nenhuma venda registrada', brNum(prd.sem_vendas, 0), ''],
    ['Sem nenhum fornecedor', brNum(prd.sem_fornecedor, 0), ''],
    ['Sem PPE, venda ou fornecedor', brNum(prd.sem_nada, 0), 'base inchada com o catálogo do CISS'],
  ];
  for (const [k, val, leitura] of linhasCad) {
    cadHtml += `<tr><td><b>${k}</b></td><td class="num">${val}</td><td>${leitura}</td></tr>`;
  }
  cadHtml += `</tbody></table><p class="nota">Unidade inconsistente: 146 produtos com “un” minúsculo em vez de “UN”. `
    + `Não há subcategorias nem famílias órfãs, e nenhuma marca sem produto.</p>`;
  cadHtml += `<h3>Produtos por categoria</h3>`;
  cadHtml += `<table><thead><tr><th>Categoria</th><th>Produtos</th></tr></thead><tbody>`;
  for (const ct of cad.categorias) {
    cadHtml += `<tr><td><b>${ct.descricao}</b></td><td class="num">${brNum(ct.produtos, 0)}</td></tr>`;
  }
  cadHtml += `</tbody></table>`;

  const forn = cad.fornecedores;
  cadHtml += `<h3>Fornecedores</h3>`;
  cadHtml += `<table><thead><tr><th>Indicador</th><th>Quantidade</th></tr></thead><tbody>`
    + `<tr><td><b>Total (todos ativos)</b></td><td class="num">${brNum(forn.total, 0)}</td></tr>`
    + `<tr><td><b>Sem CNPJ</b></td><td class="num" style="color:#dc2626;font-weight:700">${brNum(forn.sem_cnpj, 0)}</td></tr>`
    + `<tr><td><b>Sem código do fornecedor</b></td><td class="num">${brNum(forn.sem_codigo, 0)}</td></tr>`
    + `<tr><td><b>Sem e-mail</b></td><td class="num">${brNum(forn.sem_email, 0)}</td></tr>`
    + `<tr><td><b>Sem WhatsApp</b></td><td class="num">${brNum(forn.sem_whatsapp, 0)}</td></tr>`
    + `<tr><td><b>CNPJ duplicado</b></td><td class="num">${brNum(forn.cnpj_dup, 0)}</td></tr>`
    + `<tr><td><b>Sem nenhum produto vinculado</b></td><td class="num">${brNum(forn.sem_links, 0)}</td></tr>`
    + `</tbody></table><p class="nota">A busca de fornecedor no CISSPoder é por CNPJ — com 97% da base sem CNPJ, o cadastro está incompleto para o uso real.</p>`;
  cadHtml += `<h3>Maiores fornecedores por vínculos</h3>`;
  cadHtml += `<table><thead><tr><th>Código</th><th>Razão social</th><th>Produtos vinculados</th></tr></thead><tbody>`;
  for (const fl of forn.top_links) {
    cadHtml += `<tr><td>${fl.codigo}</td><td>${fl.razao_social}</td><td class="num">${brNum(fl.links, 0)}</td></tr>`;
  }
  cadHtml += `</tbody></table>`;
  cadHtml += `<h3>Usuários e permissões</h3>`;
  cadHtml += `<p class="nota">${brNum(cad.usuarios.total, 0)} usuário ativo (${cad.usuarios.perfis.map((x) => `${x.perfil}: ${x.n}`).join(', ')}). `
    + `A tabela acesso_permissoes está vazia (${brNum(cad.acesso_permissoes, 0)} linhas) — só o administrador passa nas políticas de acesso hoje.</p>`;

  // ---------- aba Preço
  const an = pr.analises;
  const tb = pr.tabelado;
  let precoTabHtml = `<h3>Análise de Preço de Venda (preco_analises)</h3>`;
  precoTabHtml += `<table><thead><tr><th>Indicador</th><th>Valor</th></tr></thead><tbody>`
    + `<tr><td><b>Linhas</b></td><td class="num">${brNum(an.linhas, 0)}</td></tr>`
    + `<tr><td><b>Período</b></td><td class="num">${brDataCurta(an.de)} a ${brDataCurta(an.ate)} (${brNum(an.datas, 0)} datas)</td></tr>`
    + `<tr><td><b>Notas fiscais</b></td><td class="num">${brNum(an.nfs, 0)}</td></tr>`
    + `<tr><td><b>SKUs</b></td><td class="num">${brNum(an.skus, 0)}</td></tr>`
    + `<tr><td><b>Fornecedores</b></td><td class="num">${brNum(an.fornecedores, 0)}</td></tr>`
    + `<tr><td><b>Sem custo atual / sem produto</b></td><td class="num">${brNum(an.sem_custo_atual, 0)} / ${brNum(an.sem_produto, 0)}</td></tr>`
    + `</tbody></table>`;
  precoTabHtml += `<h3>Preço tabelado por fornecedor</h3>`;
  precoTabHtml += `<table><thead><tr><th>Indicador</th><th>Valor</th></tr></thead><tbody>`
    + `<tr><td><b>Itens</b></td><td class="num">${brNum(tb.linhas, 0)}</td></tr>`
    + `<tr><td><b>Fornecedores com preço tabelado</b></td><td class="num">${brNum(tb.fornecedores, 0)}</td></tr>`
    + `<tr><td><b>Itens com venda menor que o custo</b></td><td class="num">${brNum(tb.venda_menor_custo, 0)}</td></tr>`
    + `<tr><td><b>Sem produto vinculado</b></td><td class="num">${brNum(tb.sem_produto, 0)}</td></tr>`
    + `</tbody></table><p class="nota">Só a NORSA tem preço tabelado (${brNum((tb.por_fornecedor[0] || {}).itens || 0, 0)} itens). `
    + `A regra 01 do NOVO PREÇO (venda tabela) só alcança os produtos dela.</p>`;
  precoTabHtml += `<h3>Variação de margem e markup</h3>`;
  precoTabHtml += `<table><thead><tr><th>Tabela</th><th>Produtos</th><th>Menor</th><th>Maior</th></tr></thead><tbody>`;
  for (const vr of pr.variacao) {
    precoTabHtml += `<tr><td><b>${vr.tab === 'margens' ? 'Variação de Margens' : 'Variação de Marckup'}</b></td>`
      + `<td class="num">${brNum(vr.linhas, 0)}</td><td class="num">${brPct(vr.min_total)}</td><td class="num">${brPct(vr.max_total)}</td></tr>`;
  }
  precoTabHtml += `</tbody></table><p class="nota">${brNum(pr.produtos_sem_variacao, 0)} produtos não têm linha de variação — só entram os que venderam com valor em set–nov/2026. `
    + `A menor margem (-566,83%) é a ração 118086, provável erro de custo ou devolução.</p>`;

  // ---------- aba Compras
  let compHtml = `<h3>Cotações</h3>`;
  compHtml += `<table><thead><tr><th>Código</th><th>Título</th><th>Status</th><th>Criada em</th><th>Itens</th><th>Envios</th><th>Respostas</th></tr></thead><tbody>`;
  for (const ct of co.cotacoes_detalhe) {
    compHtml += `<tr><td>${ct.codigo}</td><td>${ct.titulo}</td><td>${ct.status}</td>`
      + `<td>${brDataCurta(ct.criado_em)}</td><td class="num">${brNum(ct.itens, 0)}</td>`
      + `<td class="num">${brNum(ct.envios, 0)}</td><td class="num">${brNum(ct.respostas, 0)}</td></tr>`;
  }
  compHtml += `</tbody></table><p class="nota">Só existem dados de teste: 2 rascunhos vazios e 2 cotações de teste aprovadas em 12/11. `
    + `Os ${brNum(co.cotacao_itens_sem_produto, 0)} itens cotados têm SKUs que não existem no cadastro. `
    + `Envios: ${co.envios.map((x) => `${x.status}: ${x.n}`).join(', ')}, sem erros. Respostas: ${brNum(co.respostas.n, 0)} (total ${brReais(co.respostas.total)}), `
    + `${brNum(co.respostas_itens.n, 0)} itens respondidos, nenhum indisponível e nenhum sem preço. `
    + `Economia apurada: ${brReais(co.resultados.economia_total)} em ${brNum(co.resultados.n, 0)} resultados. `
    + `Aprovados: ${brNum(co.aprovadas.n, 0)} itens, ${brNum(co.aprovadas.automaticas, 0)} automáticos.</p>`;
  compHtml += `<h3>Pedidos gerados</h3>`;
  compHtml += `<table><thead><tr><th>Número</th><th>Status</th><th>Valor total</th><th>Data</th><th>Recebido</th><th>Nota fiscal</th><th>Itens</th></tr></thead><tbody>`;
  for (const pd of co.pedidos_detalhe) {
    compHtml += `<tr><td>${pd.numero}</td><td>${pd.status}</td><td class="num">${brReais(pd.valor_total)}</td>`
      + `<td>${brDataCurta(pd.data_pedido)}</td><td>${pd.recebido ? 'Sim' : 'Não'}</td>`
      + `<td>${pd.nota_fiscal || '—'}</td><td class="num">${brNum(pd.itens, 0)}</td></tr>`;
  }
  compHtml += `</tbody></table><p class="nota">Os 5 pedidos são do mesmo teste de 12/11. Nenhum foi recebido e nenhum tem nota fiscal registrada — `
    + `em todos os ${brNum(co.pedido_itens_diverg.n, 0)} itens a quantidade e o custo da NF diferem do pedido (campos vazios).</p>`;
  compHtml += `<h3>Sugestões e lista de produtos</h3>`;
  compHtml += `<p class="nota">Sugestões: ${co.sugestoes.map((x) => `${x.status}: ${x.n}`).join(', ')}. `
    + `Pedidos por sugestão: ${co.sugestoes_pedidos.map((x) => `${x.status}: ${x.n} (${brReais(x.total)})`).join(', ')}. `
    + `Lista de produtos: ${brNum(co.lista_produtos.n, 0)} itens, todos sem produto vinculado (${brNum(co.lista_produtos.sem_produto, 0)}), `
    + `${brNum(co.lista_produtos.sku_sem_cadastro, 0)} com SKU fora do cadastro.</p>`;

  // ---------- aba Fiscal
  const xm = fi.xml;
  let fiscHtml = `<h3>XMLs de notas fiscais baixados</h3>`;
  fiscHtml += `<table><thead><tr><th>Indicador</th><th>Valor</th></tr></thead><tbody>`
    + `<tr><td><b>XMLs baixados</b></td><td class="num">${brNum(xm.n, 0)}</td></tr>`
    + `<tr><td><b>Período</b></td><td class="num">${brDataCurta(xm.de)} a ${brDataCurta(xm.ate)}</td></tr>`
    + `<tr><td><b>Lojas</b></td><td class="num">${brNum(xm.lojas, 0)}</td></tr>`
    + `<tr><td><b>Sem manifestação</b></td><td class="num" style="color:#dc2626;font-weight:700">${brNum(xm.sem_manifestacao, 0)}</td></tr>`
    + `</tbody></table><p class="nota">Nenhum dos 972 XMLs foi manifestado e a baixa parou em 28/11/2026 — há um passivo de manifestação para resolver. `
    + `Pedidos de baixa de XML: ${fi.xml_pedidos.map((x) => `${x.status}: ${x.n}`).join(', ')}.</p>`;
  fiscHtml += `<h3>NCM e CEST</h3>`;
  fiscHtml += `<table><thead><tr><th>Tabela</th><th>Registros</th><th>Vencidos</th></tr></thead><tbody>`
    + `<tr><td><b>NCM</b></td><td class="num">${brNum(fi.ncm.n, 0)}</td><td class="num">${brNum(fi.ncm.vencidos, 0)}</td></tr>`
    + `<tr><td><b>CEST</b></td><td class="num">${brNum(fi.cest.n, 0)}</td><td class="num" style="color:#dc2626;font-weight:700">${brNum(fi.cest.vencidos, 0)}</td></tr>`
    + `</tbody></table><p class="nota">A tabela CEST precisa ser atualizada: 1.147 de 2.185 registros vencidos. O NCM está em dia.</p>`;

  // ---------- aba Encartes e Auditoria
  let encHtml = `<h3>Encartes</h3>`;
  encHtml += `<table><thead><tr><th>Código</th><th>Nome</th><th>Início</th><th>Fim</th><th>Itens</th></tr></thead><tbody>`;
  for (const en of ea.encartes) {
    encHtml += `<tr><td>${en.codigo}</td><td>${en.nome}</td><td>${brDataCurta(en.data_inicial)}</td>`
      + `<td>${brDataCurta(en.data_final)}</td><td class="num">${brNum(en.itens, 0)}</td></tr>`;
  }
  encHtml += `</tbody></table><p class="nota">Encarte de Natal com ${brNum(ea.encarte_itens.n, 0)} itens, todos com produto e preço. `
    + `Os estoques do encarte são um retrato do dia da carga, não são atualizados sozinhos. `
    + `Pontos Extras: ${brNum(ea.pontos_extras, 0)} registros — o projeto começa vazio, como foi criado.</p>`;
  encHtml += `<h3>Auditorias de estoque</h3>`;
  encHtml += `<table><thead><tr><th>Loja</th><th>Remetente</th><th>Data</th><th>E-mail enviado</th><th>Depósito</th><th>Auditada</th><th>Percentual</th></tr></thead><tbody>`;
  for (const au of ea.auditorias) {
    const LOJA_NOME = {
      'b7a4f02e-581b-4e60-9beb-917b9cf7f94c': 'LOJA 01 - JERUSALEM',
      'd51d158a-d7c3-4212-a151-95162e36db43': 'LOJA 02 - SANTANA',
      '42ad3c3e-ea4b-4eaa-8a46-86caa79e5a0f': 'LOJA 03 - FLUMINENSE',
      'e7b34df9-e875-416b-af68-3d63ef3302f2': 'LOJA 04 - ARACAPÉ',
    };
    encHtml += `<tr><td>${lojaCurta(LOJA_NOME[au.loja_id] || au.loja_id)}</td><td>${au.remetente_nome}</td><td>${brDataCurta(au.data_cadastro)}</td>`
      + `<td>${au.enviado_email ? 'Sim' : 'Não'}</td><td class="num">${brNum(au.qtd_deposito, 0)}</td>`
      + `<td class="num">${brNum(au.qtd_auditada, 0)}</td><td class="num">${brPct((au.percentual || 0) / 100)}</td></tr>`;
  }
  encHtml += `</tbody></table><p class="nota">As 2 auditorias têm cabeçalho mas nenhum item registrado (${brNum(ea.auditoria_itens.auditados, 0)} auditados, `
    + `${brNum(ea.auditoria_itens.deposito, 0)} de depósito). Itens de validade (val_itens): ${brNum(ea.val_itens, 0)}. `
    + `Imagens de produtos: ${brNum(ea.produto_imagens, 0)}. Relatórios de BI cadastrados: ${ea.bi_relatorios.length}.</p>`;

  // ---------- aba Ações
  let acoesHtml = `<p class="nota">Prioridade P0 = dinheiro parado ou sendo perdido agora. P1 = correção de dados e processos que distorcem os números. `
    + `P2 = higiene de cadastro.</p>`;
  acoesHtml += `<table><thead><tr><th>Prioridade</th><th>Área</th><th>Problema</th><th>Números</th><th>Correção sugerida</th></tr></thead><tbody>`;
  for (const ac of d.acoes) {
    acoesHtml += `<tr><td>${prioridadeHtml(ac.prioridade)}</td><td>${ac.area}</td><td><b>${ac.problema}</b></td>`
      + `<td>${ac.numeros}</td><td>${ac.correcao}</td></tr>`;
  }
  acoesHtml += `</tbody></table>`;

  // ---------- aba Metodologia
  const metodoHtml = `<div class="metodo"><ul>`
    + `<li><b>Base:</b> banco Supabase do JMarySystems (projeto cowbpaaaguylhlvnlaac), ${brNum(p.total_linhas, 0)} linhas em ${p.tabelas} tabelas + ${p.views} views.</li>`
    + `<li><b>Posição do estoque e dos preços:</b> Produtos por Estabelecimento, relatório 187, posição de ${d.data_posicao} (${brNum(p.ppe_links, 0)} vínculos).</li>`
    + `<li><b>Vendas:</b> produto_vendas_mensais, jan–dez/2026. Valores em reais e lucro só existem de set–nov/2026; os demais meses só têm quantidade.</li>`
    + `<li><b>Margem</b> = (preço − custo) ÷ preço. <b>Markup</b> = (preço − custo) ÷ custo. O relatório de Análise de Preço chama de “margem” o que na verdade é markup (lucro ÷ custo).</li>`
    + `<li><b>Prejuízo:</b> preço on-line abaixo do custo de reposição (e, separadamente, abaixo do custo da última compra).</li>`
    + `<li><b>Estoque parado:</b> estoque positivo sem nenhuma venda em set–nov/2026. <b>Cobertura (dias)</b> = estoque ÷ venda média diária dos 3 meses.</li>`
    + `<li><b>Ruptura:</b> vendeu no trimestre e estava com estoque ≤ 0 em ${d.data_posicao}. A visão vw_ruptura_loja usa o agregado de vendas, atualizado em 06/12/2026.</li>`
    + `<li><b>Preço divergente:</b> mesmo SKU com maior preço ÷ menor preço ≥ 1,15 entre as lojas.</li>`
    + `<li><b>Preço sugerido:</b> custo de reposição com o markup da margem alvo do relatório de Análise de Preço (quando existe) ou com o markup mediano da categoria, arredondado para ,99.</li>`
    + `<li><b>Dados desta edição:</b> análise gerada em ${d.data_geracao} a partir da carga de Dados Básicos de ${d.data_posicao}. A cada nova carga, o arquivo de dados é regenerado e o relatório passa a refletir a nova posição.</li>`
    + `</ul></div>`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Análise Geral — Produtos por Estabelecimento | Claeck Supermercados</title>
<style>
*{box-sizing:border-box} body{font-family:'Segoe UI',system-ui,Arial,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}
header{background:#0b2a4a;color:#fff;padding:26px 32px}
header h1{margin:0;font-size:26px} header p{margin:6px 0 0;color:#cbd5e1;font-size:14px}
.wrap{max-width:1240px;margin:0 auto;padding:20px 16px 48px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.card .k{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.5px}
.card .v{font-size:26px;font-weight:800;margin-top:4px} .card .s{font-size:12px;color:#64748b;margin-top:2px}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0}
.tabs button{border:1px solid #cbd5e1;background:#fff;padding:10px 14px;border-radius:8px 8px 0 0;cursor:pointer;font-size:13px;font-weight:600;color:#334155}
.tabs button.ativa{background:#0b2a4a;color:#fff;border-color:#0b2a4a}
.painel{background:#fff;border-radius:0 10px 10px 10px;padding:20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.painel.oculto{display:none}
h2{font-size:19px;margin:4px 0 12px} h3{font-size:15px;margin:22px 0 8px;color:#0b2a4a}
table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0}
th,td{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;vertical-align:top}
th{background:#f8fafc;color:#475569;font-size:12px;text-transform:uppercase}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr:hover td{background:#f8fafc}
.nota{font-size:12.5px;color:#64748b;background:#f8fafc;border-left:3px solid #0b2a4a;padding:10px 12px;border-radius:4px}
details{margin:10px 0} summary{cursor:pointer;font-weight:700;color:#0b2a4a;font-size:13px;padding:6px 0}
.metodo{font-size:13px;line-height:1.6}
.metodo li{margin:3px 0}
@media(max-width:760px){.cards{grid-template-columns:1fr 1fr} header h1{font-size:20px}}
</style>
</head>
<body>
<header>
<h1>Análise Geral — todos os dados do Supabase</h1>
<p>Produtos por Estabelecimento &middot; Claeck Supermercados &middot; Posição de ${d.data_posicao} &middot; Gerado em ${meta.dataGeracao}</p>
</header>
<div class="wrap">
<div class="cards">
<div class="card"><div class="k">Estoque a custo</div><div class="v">${brReais(p.valor_estoque_custo)}</div><div class="s">${brNum(p.ppe_links, 0)} vínculos &middot; ${brNum(p.produtos_ativos, 0)} produtos ativos</div></div>
<div class="card"><div class="k">Estoque a venda</div><div class="v">${brReais(p.valor_estoque_venda)}</div><div class="s">margem média de ${brPct(ep.margem_media_estoque)}</div></div>
<div class="card"><div class="k">Vendas set–nov/2026</div><div class="v">${brReais(p.vendas_set_nov)}</div><div class="s">lucro ${brReais(p.lucro_set_nov)} (25,8%)</div></div>
<div class="card"><div class="k">Ações sugeridas</div><div class="v">${d.acoes.length}</div><div class="s">${d.acoes.filter((a) => a.prioridade === 'P0').length} P0 &middot; ${d.acoes.filter((a) => a.prioridade === 'P1').length} P1 &middot; ${d.acoes.filter((a) => a.prioridade === 'P2').length} P2</div></div>
</div>

<div class="tabs">
<button class="ativa" data-aba="resumo">Resumo</button>
<button data-aba="estoque-preco">Estoque e Preço</button>
<button data-aba="giro">Parado e Ruptura</button>
<button data-aba="vendas">Vendas</button>
<button data-aba="cadastros">Cadastros</button>
<button data-aba="preco">Preço</button>
<button data-aba="compras">Compras e Cotação</button>
<button data-aba="fiscal">Fiscal e XML</button>
<button data-aba="encartes">Encartes e Auditoria</button>
<button data-aba="acoes">Ações Sugeridas</button>
<button data-aba="metodo">Metodologia</button>
</div>

<div class="painel" id="painel-resumo">
<h2>Resumo executivo</h2>
${resumoHtml}
</div>

<div class="painel oculto" id="painel-estoque-preco">
<h2>Estoque, margem e preço de venda</h2>
${precoHtml}
</div>

<div class="painel oculto" id="painel-giro">
<h2>Estoque parado, ruptura e cobertura</h2>
${giroHtml}
</div>

<div class="painel oculto" id="painel-vendas">
<h2>Vendas por mês e produtos mais vendidos</h2>
${vendasHtml}
</div>

<div class="painel oculto" id="painel-cadastros">
<h2>Produtos, categorias, fornecedores e usuários</h2>
${cadHtml}
</div>

<div class="painel oculto" id="painel-preco">
<h2>Análise de preço, preço tabelado e variação</h2>
${precoTabHtml}
</div>

<div class="painel oculto" id="painel-compras">
<h2>Cotações, pedidos gerados e sugestões</h2>
${compHtml}
</div>

<div class="painel oculto" id="painel-fiscal">
<h2>XMLs, NCM e CEST</h2>
${fiscHtml}
</div>

<div class="painel oculto" id="painel-encartes">
<h2>Encartes, Pontos Extras e auditorias</h2>
${encHtml}
</div>

<div class="painel oculto" id="painel-acoes">
<h2>Ações sugeridas por prioridade</h2>
${acoesHtml}
</div>

<div class="painel oculto" id="painel-metodo">
<h2>Metodologia e leitura do relatório</h2>
${metodoHtml}
</div>
</div>
<script>
for (const b of document.querySelectorAll('.tabs button')) {
  b.addEventListener('click', () => {
    for (const b2 of document.querySelectorAll('.tabs button')) b2.classList.toggle('ativa', b2 === b);
    for (const p of document.querySelectorAll('.painel')) p.classList.add('oculto');
    document.getElementById('painel-' + b.dataset.aba).classList.remove('oculto');
  });
}
</script>
</body>
</html>`;
}

async function gerarAnaliseGeral(botao, areaStatus) {
  const rotulo = botao.textContent;
  botao.disabled = true;
  const dizer = (texto) => {
    botao.textContent = texto;
    if (areaStatus) areaStatus.textContent = texto;
  };

  try {
    dizer('Buscando dados da análise…');
    const urlDados = new URL('../data/analise-geral-20261210.json', import.meta.url);
    const resposta = await fetch(urlDados, { cache: 'no-store' });
    if (!resposta.ok) throw new Error(`não foi possível carregar os dados da análise (${resposta.status})`);
    const dados = await resposta.json();
    dizer('Montando relatório…');
    const agora = new Date();
    const meta = {
      dataGeracao: agora.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    };
    const html = montarHtmlAnaliseGeral(dados, meta);
    dizer('Publicando no GitHub (Temporário)…');
    const link = await publicarTemporario(html, 'analise-geral');
    dizer('Aguardando publicação…');
    await esperarPublicacao(link);
    ui.toast(`Relatório publicado: ${link}`);
    if (areaStatus) {
      areaStatus.innerHTML = `Último relatório gerado: `
        + `<a href="${ui.esc(link)}" target="_blank" rel="noopener">${ui.esc(link)}</a>`;
    }
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast(`Não foi possível gerar o relatório (${erro.message}).`, 'erro');
    if (areaStatus) areaStatus.textContent = `Erro: ${erro.message}`;
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

// ------------------------------------------- tela de relatórios
const RELATORIOS = [
  {
    id: 'alto-giro',
    nome: 'Top 10 Produtos por Categoria de Alto Giro - Sugestão de Compras/Transferências',
    descricao: 'Com base nas vendas dos 3 últimos meses completos e no estoque atual, '
      + 'identifica os produtos de alto giro que precisam ser comprados ou transferidos '
      + 'entre lojas. O relatório é gerado aqui, salvo no GitHub em Temporário e aberto em uma nova aba.',
    prefixo: 'alto-giro',
  },
  {
    id: 'sem-venda',
    nome: 'Produtos Sem Venda',
    descricao: 'Produtos com estoque por loja e por categoria: valor em estoque (do maior para o menor), '
      + 'dias sem venda e margem alta, com vendas dos 3 últimos meses completos e o mês atual até ontem. '
      + 'O relatório é gerado aqui, salvo no GitHub em Temporário e aberto em uma nova aba.',
    prefixo: 'produtos-sem-venda',
  },
  {
    id: 'comparativo-fornecedores',
    nome: 'Comparativo da última entrada de 2 Fornecedores',
    descricao: 'Informe os dois fornecedores (código ou nome) e gera o relatório dos produtos '
      + 'em comum cuja última entrada do primeiro fornecedor veio mais cara que a do segundo, '
      + 'com diferença, estoque, preço de venda e impacto. Salvo no GitHub em Temporário e aberto em uma nova aba.',
    prefixo: 'comparativo-fornecedores',
  },
  {
    id: 'analise-geral',
    nome: 'Análise Geral',
    descricao: 'Análise geral de todos os dados do Supabase: estoque, margem, preço de venda, '
      + 'vendas, cadastros, fornecedores, compras, cotação, fiscal, XML, encartes e auditoria, '
      + 'com correções sugeridas por prioridade. Dados da posição de 10/12/2026. '
      + 'O relatório é gerado aqui, salvo no GitHub em Temporário e aberto em uma nova aba.',
    prefixo: 'analise-geral',
  },
];

async function gerarAltoGiro(botao, areaStatus) {
  const rotulo = botao.textContent;
  botao.disabled = true;
  const dizer = (texto) => {
    botao.textContent = texto;
    if (areaStatus) areaStatus.textContent = texto;
  };

  try {
    const meses = mesesReferencia();
    dizer('Buscando dados…');
    const dados = await coletarDadosGiro(meses, dizer);
    dizer('Calculando análise…');
    const analise = analisarGiro(dados, meses);
    const agora = new Date();
    const meta = {
      mesesLabel: rotuloMeses(meses),
      dataEstoque: agora.toLocaleDateString('pt-BR'),
      dataGeracao: agora.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }),
    };
    const html = montarHtmlAltoGiro(analise, meta);
    dizer('Publicando no GitHub (Temporário)…');
    const link = await publicarTemporario(html, 'alto-giro');
    dizer('Aguardando publicação…');
    await esperarPublicacao(link);
    ui.toast(`Relatório publicado: ${link}`);
    if (areaStatus) {
      areaStatus.innerHTML = `Último relatório gerado: `
        + `<a href="${ui.esc(link)}" target="_blank" rel="noopener">${ui.esc(link)}</a>`;
    }
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast(`Não foi possível gerar o relatório (${erro.message}).`, 'erro');
    if (areaStatus) areaStatus.textContent = `Erro: ${erro.message}`;
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

async function gerarSemVenda(botao, areaStatus) {
  const rotulo = botao.textContent;
  botao.disabled = true;
  const dizer = (texto) => {
    botao.textContent = texto;
    if (areaStatus) areaStatus.textContent = texto;
  };

  try {
    const meses = mesesReferencia();
    dizer('Carregando modelo…');
    const urlModelo = new URL('../data/sem-venda-template.html', import.meta.url);
    const resposta = await fetch(urlModelo, { cache: 'no-store' });
    if (!resposta.ok) throw new Error(`não foi possível carregar o modelo (${resposta.status})`);
    const modelo = await resposta.text();
    const dados = await coletarSemVenda(meses, dizer);
    dizer('Montando relatório…');
    const dataGeracao = new Date().toLocaleDateString('pt-BR');
    const html = montarHtmlSemVenda(modelo, dados, dataGeracao);
    dizer('Publicando no GitHub (Temporário)…');
    const link = await publicarTemporario(html, 'produtos-sem-venda');
    dizer('Aguardando publicação…');
    await esperarPublicacao(link);
    ui.toast(`Relatório publicado: ${link}`);
    if (areaStatus) {
      areaStatus.innerHTML = `Último relatório gerado: `
        + `<a href="${ui.esc(link)}" target="_blank" rel="noopener">${ui.esc(link)}</a>`;
    }
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast(`Não foi possível gerar o relatório (${erro.message}).`, 'erro');
    if (areaStatus) areaStatus.textContent = `Erro: ${erro.message}`;
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}


// ---------------- Comparativo da última entrada de 2 fornecedores
function codigoDoTexto(texto) {
  const t = String(texto || '').trim();
  const m = t.match(/^(\d+)/);
  return m ? m[1] : t;
}

async function ultimasEntradas(codigo) {
  const linhas = await paginar(() => sb.from('preco_analises')
    .select('sku, descricao, loja, data, numero_nf, serie_nf, custo_atual, qtd_nf_entrada, fornecedor')
    .eq('cod_fornecedor', codigo)
    .order('data', { ascending: false }));
  const mapa = new Map();
  for (const l of linhas) {
    if (!l.custo_atual || Number(l.custo_atual) <= 0) continue;
    const sku = String(l.sku);
    if (!mapa.has(sku)) mapa.set(sku, l); // ordenado por data desc: primeira é a última
  }
  return { mapa, total: linhas.length, nome: linhas[0]?.fornecedor || '' };
}

async function gerarComparativo(botao, areaStatus, raiz) {
  const rotulo = botao.textContent;
  const dizer = (texto) => {
    botao.textContent = texto;
    if (areaStatus) areaStatus.textContent = texto;
  };
  const cod1 = codigoDoTexto(raiz.querySelector('#comp-forn-1')?.value);
  const cod2 = codigoDoTexto(raiz.querySelector('#comp-forn-2')?.value);
  if (!cod1 || !cod2) { ui.toast('Informe os dois fornecedores.', 'erro'); return; }
  if (cod1 === cod2) { ui.toast('Informe dois fornecedores diferentes.', 'erro'); return; }
  botao.disabled = true;
  try {
    dizer('Buscando últimas entradas…');
    const [a, b] = await Promise.all([ultimasEntradas(cod1), ultimasEntradas(cod2)]);
    if (!a.mapa.size) throw new Error(`nenhuma entrada do fornecedor ${cod1}`);
    if (!b.mapa.size) throw new Error(`nenhuma entrada do fornecedor ${cod2}`);
    const comuns = [...a.mapa.keys()].filter((sku) => b.mapa.has(sku));
    const caros = []; const baratos = [];
    for (const sku of comuns) {
      const x = a.mapa.get(sku); const y = b.mapa.get(sku);
      const ca = Number(x.custo_atual); const cb = Number(y.custo_atual);
      const item = { sku, x, y, dif: ca - cb, pct: (ca / cb - 1) * 100 };
      (ca > cb ? caros : baratos).push(item);
    }
    caros.sort((p, q) => q.pct - p.pct);
    baratos.sort((p, q) => p.pct - q.pct);

    dizer('Buscando estoque e preço…');
    const extra = new Map();
    const skus = caros.map((c) => c.sku);
    for (let i = 0; i < skus.length; i += 100) {
      const { data: prods } = await sb.from('produtos')
        .select('id, sku, ean').in('sku', skus.slice(i, i + 100));
      for (const p of prods || []) {
        const { data: rows } = await sb.from('produto_por_estabelecimento')
          .select('estoque, preco_online').eq('produto_id', p.id);
        extra.set(String(p.sku), {
          ean: p.ean || '—',
          estoque: (rows || []).reduce((s2, r) => s2 + (Number(r.estoque) || 0), 0),
          preco: Math.max(0, ...(rows || []).map((r) => Number(r.preco_online) || 0)),
        });
      }
    }

    const br = (v) => Number(v || 0).toLocaleString('pt-BR',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const dt = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
    let impacto = 0;
    const linhasHtml = caros.map((c) => {
      const e = extra.get(c.sku) || {};
      const qtd = Number(c.x.qtd_nf_entrada) || 0;
      const imp = qtd * c.dif; impacto += imp;
      return `<tr><td>${ui.esc(c.sku)}</td>
        <td>${ui.esc(c.x.descricao || '')}<div class="sub">EAN ${ui.esc(e.ean || '—')}</div></td>
        <td class="n"><b>R$ ${br(c.x.custo_atual)}</b><div class="sub">${dt(c.x.data)} · ${ui.esc(c.x.loja || '')} · NF ${ui.esc(c.x.numero_nf || '')}/${ui.esc(c.x.serie_nf || '')} · ${br(qtd)} un</div></td>
        <td class="n">R$ ${br(c.y.custo_atual)}<div class="sub">${dt(c.y.data)} · ${ui.esc(c.y.loja || '')} · NF ${ui.esc(c.y.numero_nf || '')}/${ui.esc(c.y.serie_nf || '')}</div></td>
        <td class="n" style="color:#b3261e"><b>+R$ ${br(c.dif)}</b><div class="sub">+${br(c.pct)}%</div></td>
        <td class="n">${br(e.estoque)}</td><td class="n">R$ ${br(e.preco)}</td>
        <td class="n">R$ ${br(imp)}</td></tr>`;
    }).join('');
    const media = caros.length ? caros.reduce((s2, c) => s2 + c.pct, 0) / caros.length : 0;
    const nome1 = a.nome || cod1; const nome2 = b.nome || cod2;
    const hoje = new Date().toLocaleDateString('pt-BR');
    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Comparativo ${ui.esc(cod1)} x ${ui.esc(cod2)} — últimas entradas</title>
<style>body{font-family:Arial,sans-serif;background:#f4f6f8;color:#17202a;margin:0;padding:24px}
.wrap{max-width:1180px;margin:auto}h1{color:#0b2a4a;margin:0 0 4px}.sub{color:#667;font-size:12px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:18px 0}
.card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 1px 4px #0002}.card b{font-size:26px;color:#0b2a4a;display:block}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px #0002}
th{background:#0b2a4a;color:#fff;text-align:left;padding:10px;font-size:13px}
td{padding:10px;border-top:1px solid #e5e8eb;font-size:14px;vertical-align:top}
.n{text-align:right;white-space:nowrap}th.n{text-align:right}
.nota{background:#fff8e1;border-left:4px solid #f2b705;padding:12px 16px;border-radius:6px;margin:16px 0;font-size:14px}</style></head>
<body><div class="wrap">
<h1>Produtos mais caros em ${ui.esc(nome1)} (${ui.esc(cod1)}) do que em ${ui.esc(nome2)} (${ui.esc(cod2)})</h1>
<div class="sub">Claeck Supermercados · última entrada de cada fornecedor por produto · gerado em ${hoje}</div>
<div class="cards">
<div class="card"><b>${caros.length} de ${comuns.length}</b>produtos em comum mais caros no fornecedor ${ui.esc(cod1)}</div>
<div class="card"><b>+${br(media)}%</b>diferença média de custo</div>
<div class="card"><b>${caros.length ? `+${br(caros[0].pct)}%` : '—'}</b>maior diferença${caros.length ? ` (${ui.esc(caros[0].sku)} ${ui.esc((caros[0].x.descricao || '').slice(0, 30))})` : ''}</div>
<div class="card"><b>R$ ${br(impacto)}</b>impacto na última entrada do fornecedor ${ui.esc(cod1)} (qtd × diferença)</div>
</div>
<div class="nota"><b>Leitura:</b> dos ${a.mapa.size} produtos com entrada do fornecedor ${ui.esc(cod1)} e ${b.mapa.size} do fornecedor ${ui.esc(cod2)}, ${comuns.length} aparecem nos dois — e em <b>${caros.length} o fornecedor ${ui.esc(cod1)} veio mais caro</b>. Atenção às datas: quando a última entrada de um fornecedor é antiga e a do outro é recente, parte da diferença pode ser reajuste de tabela no período.${baratos.length ? ` ${baratos.length} item(ns) vieram mais baratos ou iguais no fornecedor ${ui.esc(cod1)}: ${baratos.map((c) => `${ui.esc(c.sku)} ${ui.esc((c.x.descricao || '').slice(0, 35))} (${br(c.pct)}%)`).join(', ')}.` : ''}</div>
<table><thead><tr><th>SKU</th><th>Produto</th><th class="n">Última entrada ${ui.esc(cod1)}</th><th class="n">Última entrada ${ui.esc(cod2)}</th><th class="n">Diferença</th><th class="n">Estoque total</th><th class="n">Preço venda</th><th class="n">Impacto última entrada</th></tr></thead>
<tbody>${linhasHtml || '<tr><td colspan="8">Nenhum produto em comum mais caro no primeiro fornecedor.</td></tr>'}</tbody></table>
<p class="sub" style="margin-top:14px">Metodologia: para cada SKU, custo atual da entrada mais recente de cada fornecedor (Análise de Preço de Venda, qualquer loja). Impacto = quantidade da última entrada do primeiro fornecedor × diferença de custo. Estoque total = soma das 4 lojas na posição atual.</p>
</div></body></html>`;

    dizer('Publicando no GitHub (Temporário)…');
    const link = await publicarTemporario(html, `comparativo-${cod1}-x-${cod2}`);
    dizer('Aguardando publicação…');
    await esperarPublicacao(link);
    ui.toast(`Relatório publicado: ${link}`);
    if (areaStatus) {
      areaStatus.innerHTML = 'Último relatório gerado: '
        + `<a href="${ui.esc(link)}" target="_blank" rel="noopener">${ui.esc(link)}</a>`;
    }
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast(`Não foi possível gerar o relatório (${erro.message}).`, 'erro');
    if (areaStatus) areaStatus.textContent = `Erro: ${erro.message}`;
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

export async function render(raiz, ctx) {
  ctx.setTitulo('Relatórios');

  raiz.innerHTML = `
    <div class="cartao">
      <h2 style="margin-top:0">Relatórios</h2>
      <p class="sub">Escolha um relatório para gerar. O arquivo é salvo no GitHub em Temporário e aberto em uma nova aba.</p>
      <div id="lista-relatorios">
        ${RELATORIOS.map((r) => `
          <div class="cartao" style="margin:14px 0">
            <h3 style="margin:0 0 6px">${ui.esc(r.nome)}</h3>
            <p class="sub" style="margin:0 0 12px">${ui.esc(r.descricao)}</p>
            ${r.id === 'comparativo-fornecedores' ? `
            <div class="grade grade-2" style="max-width:980px;margin-bottom:12px">
              <label class="campo"><span>Fornecedor 1 (mais caro)</span>
                <input type="search" id="comp-forn-1" list="lista-fornecedores-comp"
                       placeholder="Ex.: 1192 ou DAG"></label>
              <label class="campo"><span>Fornecedor 2 (comparação)</span>
                <input type="search" id="comp-forn-2" list="lista-fornecedores-comp"
                       placeholder="Ex.: 1038 ou Rede Integrada"></label>
              <datalist id="lista-fornecedores-comp"></datalist>
            </div>` : ''}
            <div class="linha-acoes" style="margin-top:0">
              <button type="button" class="botao-primario" data-relatorio="${ui.esc(r.id)}">Gerar relatório</button>
            </div>
            <p class="sub" data-status="${ui.esc(r.id)}" style="margin:10px 0 0"></p>
          </div>`).join('')}
      </div>
    </div>`;

  (async () => {
    try {
      const forn = await paginar(() => sb.from('fornecedores')
        .select('codigo_fornecedor, razao_social').order('razao_social'));
      const lista = raiz.querySelector('#lista-fornecedores-comp');
      if (lista) {
        lista.innerHTML = forn.filter((f) => f.codigo_fornecedor)
          .map((f) => `<option value="${ui.esc(f.codigo_fornecedor)} - ${ui.esc(f.razao_social || '')}"></option>`).join('');
      }
    } catch (_) { /* datalist é só ajuda; código digitado funciona */ }
  })();

  raiz.querySelectorAll('[data-relatorio]').forEach((botao) => {
    botao.addEventListener('click', async () => {
      const id = botao.dataset.relatorio;
      const areaStatus = raiz.querySelector(`[data-status="${id}"]`);
      if (id === 'alto-giro') await gerarAltoGiro(botao, areaStatus);
      if (id === 'sem-venda') await gerarSemVenda(botao, areaStatus);
      if (id === 'analise-geral') await gerarAnaliseGeral(botao, areaStatus);
      if (id === 'comparativo-fornecedores') await gerarComparativo(botao, areaStatus, raiz);
    });
  });
}
