// Relatórios gerados no app e publicados no repositório temporário.
// Primeiro relatório: Top 10 Produtos por Categoria de Auto Giro —
// Sugestão de Compras/Transferências.
import { sb, listar } from '../api.js?v=20261205g';
import * as ui from '../ui.js?v=20261205g';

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

// ------------------------------------------- coleta dos dados de auto giro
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
// e 100104 (BANANA PRATA KG); e produtos com categoria HORTIFRUTI + marca
// CAMPO OURO VERDE + família CONSIGNADOS (no cadastro, CAMPO OURO VERDE é
// marca, não subcategoria).
const EXCLUIR_SKUS = new Set(['100255', '100104']);

function excluidoRegra(p) {
  if (EXCLUIR_SKUS.has(p.sku)) return true;
  return p.categoria === 'HORTIFRUTI'
    && p.marca === 'CAMPO OURO VERDE'
    && p.familia === 'CONSIGNADOS';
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
        motivo: EXCLUIR_SKUS.has(p.sku) ? 'SKU excluído' : 'HORTIFRUTI / CAMPO OURO VERDE / CONSIGNADOS',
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

function montarHtmlAutoGiro(a, meta) {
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
<title>Auto Giro — Produtos por Estabelecimento | Claeck Supermercados</title>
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
<h1>Auto Giro — Produtos que precisam ser comprados ou transferidos</h1>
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
<li><b>Auto giro / top 10:</b> em cada categoria, os 10 produtos com maior quantidade vendida nos 3 meses, somando as 4 lojas. Só eles entram nesta análise (${a.n_produtos_universo} produtos em ${a.n_categorias_com_venda} categorias).</li>
<li><b>Compra sugerida:</b> para produto do top 10 com cobertura abaixo de 5 dias na loja, a quantidade necessária para chegar a 5 dias de cobertura. Valor = quantidade × custo de reposição (se o custo for zero ou inválido, usa o preço on-line; sem custo válido, o valor fica em branco).</li>
<li><b>Transferência sugerida:</b> quando uma loja está crítica (menos de 5 dias) e outra tem excesso (mais de 45 dias) do mesmo produto. Quantidade = o menor entre o necessário para a loja destino chegar a 5 dias e o excedente da origem acima de 30 dias.</li>
<li><b>Exclusões aplicadas (08/12/2026, a pedido do usuário):</b> ${a.n_excluidos_regra} produtos fora do relatório — PEIXE CARA/TILAPIA KG (SKU 100255), BANANA PRATA KG (SKU 100104) e todos os produtos com categoria HORTIFRUTI, marca CAMPO OURO VERDE e família CONSIGNADOS (no cadastro, CAMPO OURO VERDE é marca, não subcategoria). Eles não entram no top 10, nas compras nem nas transferências.</li>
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

// ------------------------------------------- tela de relatórios
const RELATORIOS = [
  {
    id: 'auto-giro',
    nome: 'Top 10 Produtos por Categoria de Auto Giro - Sugestão de Compras/Transferências',
    descricao: 'Com base nas vendas dos 3 últimos meses completos e no estoque atual, '
      + 'identifica os produtos de alto giro que precisam ser comprados ou transferidos '
      + 'entre lojas. O relatório é gerado aqui, salvo no GitHub em Temporário e aberto em uma nova aba.',
    prefixo: 'auto-giro',
  },
];

async function gerarAutoGiro(botao, areaStatus) {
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
    const html = montarHtmlAutoGiro(analise, meta);
    dizer('Publicando no GitHub (Temporário)…');
    const link = await publicarTemporario(html, 'auto-giro');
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
            <div class="linha-acoes" style="margin-top:0">
              <button type="button" class="botao-primario" data-relatorio="${ui.esc(r.id)}">Gerar relatório</button>
            </div>
            <p class="sub" data-status="${ui.esc(r.id)}" style="margin:10px 0 0"></p>
          </div>`).join('')}
      </div>
    </div>`;

  raiz.querySelectorAll('[data-relatorio]').forEach((botao) => {
    botao.addEventListener('click', async () => {
      const id = botao.dataset.relatorio;
      const areaStatus = raiz.querySelector(`[data-status="${id}"]`);
      if (id === 'auto-giro') await gerarAutoGiro(botao, areaStatus);
    });
  });
}
