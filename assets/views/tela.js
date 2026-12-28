// Produtos por estabelecimento: lojas, produtos vinculados e estoque.
import { sb, listar, criar, atualizar, excluir } from '../api.js?v=20261205g';
import * as ui from '../ui.js?v=20261205g';

const TAMANHO = 100;

// Busca por descrição: termos separados por espaço ou % (ex.: acucar%estrela),
// cada termo precisa aparecer, em qualquer ordem e com ou sem acento.
const VARIANTES = { a:'aáàâãä', e:'eéèêë', i:'iíìîï', o:'oóòôõö', u:'uúùûü', c:'cç', n:'nñ' };
const padroesDescricao = (t) => String(t || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .map((termo) => [...termo].map((ch) => VARIANTES[ch] ? `[${VARIANTES[ch]}]` : ch).join(''));


/**
 * Compra somada das notas (Análise de Preço de Venda): quantidade =
 * QTD NF ENTRADA de cada nota, valor = valor_compra de cada nota.
 * Sem ano/mês soma todas as notas; com ano/mês, só as do mês.
 */
async function compraDasNotas(lojaId, produtoId, ano, mes) {
  let consulta = sb.from('preco_analises')
    .select('qtd_nf_entrada, valor_compra')
    .eq('loja_id', lojaId)
    .eq('produto_id', produtoId);
  if (ano && mes) {
    const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
    const fim = mes === 12
      ? `${ano + 1}-01-01`
      : `${ano}-${String(mes + 1).padStart(2, '0')}-01`;
    consulta = consulta.gte('data', inicio).lt('data', fim);
  }
  const { data } = await consulta;
  const linhas = data || [];
  return {
    quantidade: linhas.reduce(
      (s, l) => s + (Number(l.qtd_nf_entrada) || 0), 0),
    valor: linhas.reduce((s, l) => s + (Number(l.valor_compra) || 0), 0),
  };
}

/** Soma de todos os meses: quantidade, venda, lucro, custo e indicadores. */
async function totaisDoProduto(lojaId, produtoId) {
  const { data } = await sb.from('produto_vendas_mensais')
    .select('quantidade, valor_venda, valor_lucro')
    .eq('loja_id', lojaId)
    .eq('produto_id', produtoId);

  const linhas = data || [];
  const qtd = linhas.reduce((s, l) => s + (Number(l.quantidade) || 0), 0);
  const venda = linhas.reduce((s, l) => s + (Number(l.valor_venda) || 0), 0);
  const lucro = linhas.reduce((s, l) => s + (Number(l.valor_lucro) || 0), 0);
  const custo = venda - lucro;
  const compra = await compraDasNotas(lojaId, produtoId).catch(
    () => ({ quantidade: 0, valor: 0 }));
  const qtdComprada = compra.quantidade;
  const valorCompra = compra.valor;

  return {
    qtd,
    venda,
    lucro,
    custo,
    margem: venda ? (lucro / venda) * 100 : 0,
    markup: custo ? (lucro / custo) * 100 : 0,
    precoMedio: qtd ? venda / qtd : 0,
    qtdComprada,
    valorCompra,
  };
}

/** Preenche os campos de total no modal. */
function preencherTotais(corpo, totais) {
  const definir = (id, valor, decimais) => {
    const campo = corpo.querySelector(`#${id}`);
    if (campo) campo.value = (Number(valor) || 0).toFixed(decimais);
  };

  definir('tot-qtd', totais.qtd, 3);
  definir('tot-venda', totais.venda, 2);
  definir('tot-lucro', totais.lucro, 2);
  definir('tot-custo', totais.custo, 2);
  definir('tot-margem', totais.margem, 2);
  definir('tot-markup', totais.markup, 2);
  definir('tot-preco-medio', totais.precoMedio, 2);
  definir('tot-qtd-comprada', totais.qtdComprada, 3);
  definir('tot-valor-compra', totais.valorCompra, 2);
}


/** Últimos custos conhecidos na Análise de Preço de Venda. */
async function custosDaAnalise(lojaId, produtoId) {
  const { data } = await sb.from('preco_analises')
    .select('custo_atual, custo_gerencial, data')
    .eq('loja_id', lojaId)
    .eq('produto_id', produtoId)
    .order('data', { ascending: false })
    .limit(1)
    .maybeSingle();

  return {
    ultimaCompra: Number(data?.custo_atual) || 0,
    reposicao: Number(data?.custo_gerencial) || 0,
  };
}

/** Linha mais recente da Análise de Preço de Venda para o produto nesta loja.
    Mais recente = maior data; desempate por maior criado_em. */
async function analiseCadastro(lojaId, produtoId) {
  const { data } = await sb.from('preco_analises')
    .select('id, margem_lucro, margem_praticada, data, criado_em')
    .eq('loja_id', lojaId)
    .eq('produto_id', produtoId)
    .order('data', { ascending: false })
    .order('criado_em', { ascending: false })
    .limit(1)
    .maybeSingle();

  return data || null;
}


/** % Marckup Cadastro (aba Cadastro, coluna margem_lucro da Análise):
    percentual de lucro sobre o preço de custo, sem conversão. */
function markupDoCadastro(linha) {
  if (!linha || linha.margem_lucro == null || linha.margem_lucro === '') return null;
  const markup = Number(linha.margem_lucro);
  return Number.isFinite(markup) ? markup : null;
}

/** Aba Precificação: calculadora de preço pelo % Marckup Cadastro.
    Lucro = custo x markup; taxa e marketing são percentuais sobre o
    preço de venda: Preço = (custo + despesas + lucro) / (1 - taxa - marketing),
    sem tributos. */
function painelPrecificacaoHtml(custoInicial = 0, markupInicial = 0) {
  const campo = (id, rotulo, ajuda, valor, prefixo, sufixo) => `
    <label class="campo" style="margin-bottom:4px"><span>${rotulo}</span>
      <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;
                   border-radius:10px;padding:0 10px;background:#fff">
        ${prefixo ? `<span class="sub">${prefixo}</span>` : ''}
        <input id="${id}" type="number" step="0.01" min="0" value="${valor}"
               style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
        ${sufixo ? `<span class="sub">${sufixo}</span>` : ''}
      </span>
      <span class="sub" style="font-weight:400">${ajuda}</span></label>`;
  const linha = (id, cor, rotulo) => `
    <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;
                border-bottom:1px solid rgba(255,255,255,.08)">
      <span><span style="color:${cor}">●</span> ${rotulo}</span>
      <strong id="${id}">R$ 0,00</strong></div>`;
  return `
  <div style="display:grid;grid-template-columns:1.15fr .85fr;gap:16px;align-items:start"
       class="prec-grade">
    <div>
      <p style="font-weight:600;margin:0 0 8px">Custos</p>
      <div class="grade grade-2">
        ${campo('prec-custo', 'Preço de custo', 'Quanto você paga pelo produto.',
                Number(custoInicial) > 0 ? Number(custoInicial).toFixed(2) : '0', 'R$', '')}
        ${campo('prec-despesas', 'Despesas fixas',
                'Opcional. Embalagem, energia e outros custos.', '0', 'R$', '')}
      </div>
      <p style="font-weight:600;margin:14px 0 8px">Percentuais</p>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
        ${campo('prec-taxa', 'Taxa do meio de pagamento',
                'Opcional. Sobre o preço de venda.', '0', '', '%')}
        ${campo('prec-markup', '% Marckup Cadastro', 'Lucro sobre o preço de custo.',
                Number(markupInicial) > 0 ? Number(markupInicial).toFixed(2) : '0', '', '%')}
        ${campo('prec-marketing', 'Investimento em marketing',
                'Opcional. Sobre o preço de venda.', '0', '', '%')}
      </div>
      <div style="display:flex;align-items:center;gap:16px;margin-top:16px">
        <button type="button" id="prec-calcular"
          style="background:#d90429;color:#fff;border:0;border-radius:999px;
                 padding:10px 12px 10px 20px;font-weight:700;cursor:pointer;
                 display:inline-flex;align-items:center;gap:12px">Calcular preço
          <span style="background:#111;border-radius:50%;width:28px;height:28px;
                       display:inline-flex;align-items:center;justify-content:center">→</span>
        </button>
        <button type="button" id="prec-limpar"
          style="background:none;border:0;cursor:pointer;color:#475569">Limpar campos</button>
      </div>
      <p class="sub" id="prec-erro" style="color:#b91c1c;margin-top:10px"></p>
    </div>
    <div style="background:linear-gradient(160deg,#3a0d0d,#120404);color:#fff;
                border-radius:16px;padding:20px">
      <p style="margin:0;font-size:12px;letter-spacing:.08em;font-weight:700">
        <span style="color:#ff3b30">●</span> PREÇO SUGERIDO DE VENDA</p>
      <p id="prec-preco" style="font-size:44px;font-weight:800;margin:10px 0 16px">R$ 0,00</p>
      <div style="display:flex;height:8px;border-radius:999px;overflow:hidden;
                  background:rgba(255,255,255,.15);margin-bottom:14px">
        <div id="prec-bar-custo" style="background:#fff;width:0%"></div>
        <div id="prec-bar-despesas" style="background:#a855f7;width:0%"></div>
        <div id="prec-bar-taxa" style="background:#f97316;width:0%"></div>
        <div id="prec-bar-marketing" style="background:#3b82f6;width:0%"></div>
        <div id="prec-bar-lucro" style="background:#22c55e;width:0%"></div>
      </div>
      ${linha('prec-val-custo', '#fff', 'Custo do produto')}
      ${linha('prec-val-despesas', '#a855f7', 'Despesas fixas')}
      ${linha('prec-val-taxa', '#f97316',
              'Taxa do meio de pagamento <span id="prec-rot-taxa">(0,00%)</span>')}
      ${linha('prec-val-marketing', '#3b82f6',
              'Investimento em marketing <span id="prec-rot-marketing">(0,00%)</span>')}
      ${linha('prec-val-lucro', '#22c55e',
              'Lucro <span id="prec-rot-markup">(0,00%)</span>')}
      <p style="color:rgba(255,255,255,.65);font-size:12px;margin:14px 0 0">
        Sugestão pelo % Marckup Cadastro sobre o custo, sem tributos.</p>
    </div>
  </div>
  <style>@media (max-width:760px){.prec-grade{grid-template-columns:1fr !important}}</style>`;
}

function ligarPrecificacao(corpo) {
  const ids = ['prec-custo', 'prec-despesas', 'prec-taxa', 'prec-markup', 'prec-marketing'];
  const campo = (id) => corpo.querySelector(`#${id}`);
  const numero = (id) => Number(String(campo(id)?.value ?? '').replace(',', '.')) || 0;
  const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const pct = (v) => `(${v.toFixed(2).replace('.', ',')}%)`;
  const tocados = new Set();

  const calcular = () => {
    const custo = numero('prec-custo');
    const despesas = numero('prec-despesas');
    const taxa = numero('prec-taxa');
    const markup = numero('prec-markup');
    const marketing = numero('prec-marketing');
    const somaPctVenda = taxa + marketing;
    const lucro = custo * markup / 100;
    const erro = campo('prec-erro');
    let preco = 0;
    if (custo <= 0) {
      erro.textContent = 'Informe o preço de custo para calcular.';
    } else if (somaPctVenda >= 100) {
      erro.textContent = 'Taxa + marketing somam 100% ou mais do preço de venda: reduza os percentuais.';
    } else {
      erro.textContent = '';
      preco = (custo + despesas + lucro) / (1 - somaPctVenda / 100);
    }
    const partes = {
      custo, despesas,
      taxa: preco * taxa / 100,
      marketing: preco * marketing / 100,
      lucro: preco > 0 ? lucro : 0,
    };
    campo('prec-preco').textContent = brl(preco);
    for (const [nome, valor] of Object.entries(partes)) {
      campo(`prec-val-${nome}`).textContent = brl(valor);
      campo(`prec-bar-${nome}`).style.width =
        preco > 0 ? `${(valor / preco) * 100}%` : '0%';
    }
    campo('prec-rot-taxa').textContent = pct(taxa);
    campo('prec-rot-marketing').textContent = pct(marketing);
    campo('prec-rot-markup').textContent = pct(markup);
  };

  for (const id of ids) {
    campo(id)?.addEventListener('input', () => { tocados.add(id); calcular(); });
  }
  campo('prec-calcular')?.addEventListener('click', calcular);
  campo('prec-limpar')?.addEventListener('click', () => {
    for (const id of ids) { campo(id).value = '0'; tocados.add(id); }
    calcular();
  });
  calcular();

  return {
    // Pré-preenche custo/% Marckup Cadastro sem sobrescrever o digitado na aba.
    sincronizar(custo, markup) {
      if (Number(custo) > 0 && !tocados.has('prec-custo')) {
        campo('prec-custo').value = Number(custo).toFixed(2);
      }
      if (markup != null && Number.isFinite(Number(markup))
          && !tocados.has('prec-markup')) {
        campo('prec-markup').value = Number(markup).toFixed(2);
      }
      calcular();
    },
    reiniciar() {
      tocados.clear();
      for (const id of ids) campo(id).value = '0';
      calcular();
    },
  };
}

export async function render(raiz, ctx) {
  ctx.setTitulo('Produtos por Estabelecimento');

  const podeEditar = ctx.pode('cotacao', 'editar') || ctx.pode('produtos', 'editar');

  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  let atual = lojas[0] || null;

  let termo = '';
  let campo = 'todos';       // todos | sku | ean | descricao | estabelecimento
  let situacao = 'ativo';    // ativo | inativo | todos
  let carregados = [];
  let temMais = false;

  raiz.innerHTML = `
    <div class="cartao" style="margin-bottom:16px">
      <div class="grade grade-3" style="max-width:980px">
        <label class="campo"><span>Filtrar</span>
          <input type="search" id="filtro" placeholder="SKU, EAN ou descrição"></label>
        <label class="campo"><span>Situação</span>
          <select id="situacao">
            <option value="ativo" selected>Ativos</option>
            <option value="inativo">Inativos</option>
            <option value="todos">Todos</option>
          </select></label>
        <label class="campo"><span>Consultar por</span>
          <select id="campo">
            <option value="todos" selected>Nenhum (todos os campos)</option>
            <option value="sku">SKU</option>
            <option value="ean">EAN</option>
            <option value="descricao">Descrição</option>
            <option value="estabelecimento">Estabelecimento</option>
          </select></label>
      </div>
    </div>

    <div class="duas-colunas">
      <div class="cartao">
        <div class="cartao-topo"><h2>Estabelecimentos</h2></div>
        <div class="lista-usuarios" id="lojas"></div>
      </div>

      <div class="cartao">
        <div class="cartao-topo">
          <h2 id="titulo-loja">${atual ? ui.esc(atual.nome) : 'Produtos'}</h2>
          ${podeEditar && atual ? '<button type="button" class="botao-primario" id="adicionar">Adicionar produto</button>' : ''}
        </div>
        <div id="lista"></div>
        <div class="linha-acoes" style="margin-top:12px;justify-content:center">
          <button type="button" class="botao-pequeno" id="mais" hidden>Carregar mais</button>
        </div>
      </div>
    </div>`;

  const painelLojas = raiz.querySelector('#lojas');
  const alvo = raiz.querySelector('#lista');
  const titulo = raiz.querySelector('#titulo-loja');
  const botaoMais = raiz.querySelector('#mais');
  const campoSelect = raiz.querySelector('#campo');
  const situacaoSelect = raiz.querySelector('#situacao');
  const filtro = raiz.querySelector('#filtro');

  const contagens = new Map();

  async function contarDaLoja(lojaId) {
    const { count } = await sb.from('produto_por_estabelecimento')
      .select('*', { count: 'exact', head: true })
      .eq('loja_id', lojaId);
    contagens.set(lojaId, count || 0);
    return count || 0;
  }

  function desenharLojas() {
    const t = termo.toLowerCase();
    const visiveis = lojas.filter((l) => {
      if (campo !== 'estabelecimento' || !t) return true;
      return `${l.nome} ${l.nome_fantasia || ''}`.toLowerCase().includes(t);
    });

    painelLojas.innerHTML = visiveis.length ? visiveis.map((l) => `
      <button type="button" data-loja="${ui.esc(l.id)}" class="${atual && l.id === atual.id ? 'ativo' : ''}">
        <span><span class="nome">${ui.esc(l.nome)}</span><br>
          <span class="doc">${ui.esc(l.nome_fantasia || '—')}</span></span>
        <span class="sub">${ui.num(contagens.get(l.id) ?? 0, 0)}</span>
      </button>`).join('') : ui.vazio('Nenhum estabelecimento encontrado.');

    for (const b of painelLojas.querySelectorAll('[data-loja]')) {
      b.addEventListener('click', () => {
        atual = lojas.find((x) => x.id === b.dataset.loja) || null;
        titulo.textContent = atual ? atual.nome : 'Produtos';
        desenharLojas();
        carregar(true);
      });
    }
  }

  function consulta(offset) {
    // Parte de produtos ordenados por SKU (índice único) e só confere o
    // vínculo com a loja até completar a página. A consulta antiga partia
    // dos vínculos, juntava tudo, ordenava e contava o total exato —
    // estourava o statement timeout com ~20 mil vínculos por loja.
    // Busca 1 linha a mais para saber se há próxima página, sem count.
    let q = sb.from('produtos')
      .select('id, sku, ean, descricao, unidade, produto_por_estabelecimento!inner(id, estoque, preco_online, preco_offline, custo_reposicao, custo_ultima_compra)')
      .eq('produto_por_estabelecimento.loja_id', atual.id);

    if (situacao !== 'todos') {
      q = q.eq('ativo', situacao === 'ativo');
    }

    if (termo) {
      if (campo === 'sku') q = q.eq('sku', termo);
      else if (campo === 'ean') q = q.eq('ean', termo);
      else if (campo === 'descricao') { for (const padrao of padroesDescricao(termo)) q = q.filter('descricao', 'imatch', padrao); }
      else q = q.or(`sku.ilike.%${termo}%,ean.ilike.%${termo}%,descricao.ilike.%${termo}%`);
    }

    return q.order('sku', { ascending: true }).range(offset, offset + TAMANHO);
  }

  async function carregar(resetar) {
    if (!atual) { alvo.innerHTML = ui.vazio('Escolha um estabelecimento.'); return; }
    if (resetar) carregados = [];

    alvo.innerHTML = '<div class="carregando">Carregando…</div>';

    try {
      const { data, error } = await consulta(carregados.length);
      if (error) throw new Error(error.message);

      const linhas = (data || []).map((p) => {
        const v = Array.isArray(p.produto_por_estabelecimento)
          ? p.produto_por_estabelecimento[0]
          : p.produto_por_estabelecimento;
        return {
          ...v,
          produtos: { id: p.id, sku: p.sku, ean: p.ean, descricao: p.descricao, unidade: p.unidade },
        };
      });

      temMais = linhas.length > TAMANHO;
      carregados = carregados.concat(linhas.slice(0, TAMANHO));
      desenharTabela();
    } catch (erro) {
      alvo.innerHTML = `<div class="erro">${ui.esc(erro.message)}</div>`;
    }
  }

  function desenharTabela() {
    if (!carregados.length) {
      alvo.innerHTML = ui.vazio(termo
        ? 'Nenhum produto encontrado com esse filtro.'
        : 'Nenhum produto ligado a este estabelecimento.');
      botaoMais.hidden = true;
      return;
    }

    const totalEstoque = carregados.reduce((s, v) => s + (Number(v.estoque) || 0), 0);

    alvo.innerHTML = `
      <p class="sub">${ui.num(carregados.length, 0)} produto(s) carregado(s)${temMais ? ' — há mais' : ''}</p>
      <div class="tabela-rolagem"><table>
        <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
          <th class="num">Estoque</th><th></th></tr></thead>
        <tbody>
          ${carregados.map((v) => {
            const p = v.produtos || {};
            return `<tr>
              <td class="mono">${ui.esc(p.sku || '—')}</td>
              <td class="mono">${ui.esc(p.ean || '—')}</td>
              <td>${ui.esc(p.descricao || '—')}</td>
              <td>${ui.esc(p.unidade || '—')}</td>
              <td class="num">${ui.num(v.estoque, 3)}</td>
              <td class="acoes">${podeEditar ? `
                <button type="button" class="botao-pequeno" data-estoque="${ui.esc(v.id)}">Editar</button>
                <button type="button" class="botao-pequeno botao-perigo" data-remover="${ui.esc(v.id)}">Remover</button>`
                : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot><tr><th colspan="4" class="num">Total desta página</th>
          <th class="num">${ui.num(totalEstoque, 3)}</th><th></th></tr></tfoot>
      </table></div>`;

    botaoMais.hidden = !temMais;
    botaoMais.textContent = `Carregar mais (${carregados.length} carregados)`;
    ligarAcoes();
  }

  function ligarAcoes() {
    for (const b of alvo.querySelectorAll('[data-estoque]')) {
      b.addEventListener('click', () => {
        const vinculo = carregados.find((v) => v.id === b.dataset.estoque);
        if (!vinculo) return;
        const p = vinculo.produtos || {};
        const produtoId = p.id;

        const anoAtual = new Date().getFullYear();
        const mesAtual = new Date().getMonth() + 1;

        const { fechar, corpo } = ui.modal({
          titulo: `Editar — ${p.sku || ''} ${p.descricao || ''}`.trim(),
          largura: '720px',
          corpo: `
            <div class="abas-modal" role="tablist">
              <button type="button" class="aba-modal ativa" data-aba="basicos"
                role="tab" aria-selected="true">Dados Básicos</button>
              <button type="button" class="aba-modal" data-aba="anomes"
                role="tab" aria-selected="false">Dados Por Ano e Mês</button>
              <button type="button" class="aba-modal" data-aba="cadastro"
                role="tab" aria-selected="false">Cadastro</button>
              <button type="button" class="aba-modal" data-aba="precificacao"
                role="tab" aria-selected="false">Precificação</button>
            </div>

            <div class="painel-modal" id="painel-basicos">
              <div class="grade grade-2">
                <label class="campo"><span>Estoque Atual</span>
                  <input id="estoque" type="number" step="0.001"
                         value="${vinculo.estoque ?? 0}" autofocus></label>
                <label class="campo"><span>QTD Venda Média Diária</span>
                  <input id="media-diaria" type="number" step="0.001" value="0"
                         readonly style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>QTD Venda Média Por Mês</span>
                  <input id="media-mensal" type="number" step="0.001" value="0"
                         readonly style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Preço On-Line (R$)</span>
                  <input id="preco-online" type="number" step="0.01"
                         value="${vinculo.preco_online ?? 0}"></label>
                <label class="campo"><span>Preço Off-Line (R$)</span>
                  <input id="preco-offline" type="number" step="0.01"
                         value="${vinculo.preco_offline ?? 0}"></label>
                <label class="campo"><span>Custo de Reposição (R$)</span>
                  <input id="custo-reposicao" type="number" step="0.01"
                         value="${vinculo.custo_reposicao ?? 0}"></label>
                <label class="campo"><span>Custo Última Compra (R$)</span>
                  <input id="custo-compra" type="number" step="0.01"
                         value="${vinculo.custo_ultima_compra ?? 0}"></label>
              </div>
              <div class="grade grade-2" style="margin-top:12px;padding-top:12px;border-top:1px dashed #cbd5e1">
                <label class="campo"><span>Quantidade Total Vendida</span>
                  <input id="tot-qtd" type="number" step="0.001" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Valor Total Venda (R$)</span>
                  <input id="tot-venda" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Valor Total Lucro (R$)</span>
                  <input id="tot-lucro" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Valor Total Custo (R$)</span>
                  <input id="tot-custo" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>% MARGEM Total</span>
                  <input id="tot-margem" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>% MARKUP Total</span>
                  <input id="tot-markup" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Preço Médio Venda Total (R$)</span>
                  <input id="tot-preco-medio" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Total Quantidade Comprada</span>
                  <input id="tot-qtd-comprada" type="number" step="0.001" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Total Valor Compra (R$)</span>
                  <input id="tot-valor-compra" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
              </div>
            </div>

            <div class="painel-modal oculto" id="painel-anomes">
              <div class="grade grade-2">
                <label class="campo"><span>Ano</span>
                  <input id="ano" type="number" step="1" min="2000" max="2100"
                         value="${anoAtual}"></label>
                <label class="campo"><span>Mês</span>
                  <select id="mes">
                    ${['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                       'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
                      .map((nome, i) => `<option value="${i + 1}"${
                        i + 1 === mesAtual ? ' selected' : ''}>${nome}</option>`)
                      .join('')}
                  </select></label>
                <label class="campo"><span>Quantidade Comprada</span>
                  <input id="quantidade-comprada" type="number" step="0.001" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Valor Compra (R$)</span>
                  <input id="valor-compra" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>Quantidade Vendida</span>
                  <input id="quantidade-vendida" type="number" step="0.001" value="0"></label>
                <label class="campo"><span>Valor Venda (R$)</span>
                  <input id="valor-venda" type="number" step="0.01" value="0"></label>
                <label class="campo"><span>Valor Lucro (R$)</span>
                  <input id="valor-lucro" type="number" step="0.01" value="0"></label>
                <label class="campo"><span>Valor Custo (R$)</span>
                  <input id="valor-custo" type="number" step="0.01" value="0"
                         readonly style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>% Margem</span>
                  <input id="percentual-lucro" type="number" step="0.01" value="0"
                         readonly style="background:#f1f5f9;font-weight:600"></label>
                <label class="campo"><span>% Markup</span>
                  <input id="percentual-markup" type="number" step="0.01" value="0"
                         readonly style="background:#f1f5f9;font-weight:600"></label>
              </div>
            </div>

            <div class="painel-modal oculto" id="painel-cadastro">
              <div id="cadastro-lojas"></div>
              <p class="sub" style="margin-top:10px">Valores da linha mais recente da
                Análise de Preço de Venda para este produto em cada loja.
                Só a loja selecionada pode ser editada.</p>
            </div>

            <div class="painel-modal oculto" id="painel-precificacao">
              ${painelPrecificacaoHtml(
                Number(vinculo.custo_ultima_compra) || Number(vinculo.custo_reposicao) || 0)}
            </div>

            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        // abas
        for (const aba of corpo.querySelectorAll('.aba-modal')) {
          aba.addEventListener('click', () => {
            for (const b2 of corpo.querySelectorAll('.aba-modal')) {
              const ativa = b2 === aba;
              b2.classList.toggle('ativa', ativa);
              b2.setAttribute('aria-selected', String(ativa));
            }
            corpo.querySelector('#painel-basicos')
              .classList.toggle('oculto', aba.dataset.aba !== 'basicos');
            corpo.querySelector('#painel-anomes')
              .classList.toggle('oculto', aba.dataset.aba !== 'anomes');
            corpo.querySelector('#painel-cadastro')
              .classList.toggle('oculto', aba.dataset.aba !== 'cadastro');
            corpo.querySelector('#painel-precificacao')
              .classList.toggle('oculto', aba.dataset.aba !== 'precificacao');
            if (aba.dataset.aba === 'precificacao') {
              prec.sincronizar(
                Number(corpo.querySelector('#custo-compra')?.value)
                  || Number(corpo.querySelector('#custo-reposicao')?.value) || 0,
                markupDoCadastro(cadastroAtual
                  ? { margem_lucro: corpo.querySelector('#cad-marckup')?.value }
                  : null));
            }
          });
        }

        const prec = ligarPrecificacao(corpo);
        const campoVenda = corpo.querySelector('#valor-venda');
        const campoLucro = corpo.querySelector('#valor-lucro');
        const campoCusto = corpo.querySelector('#valor-custo');
        const campoMargem = corpo.querySelector('#percentual-lucro');
        const campoMarkup = corpo.querySelector('#percentual-markup');

        const recalcular = () => {
          const venda = Number(campoVenda.value) || 0;
          const lucro = Number(campoLucro.value) || 0;
          const custo = venda - lucro;
          campoCusto.value = custo.toFixed(2);
          campoMargem.value = venda > 0 ? ((lucro / venda) * 100).toFixed(2) : '0.00';
          campoMarkup.value = custo > 0 ? ((lucro / custo) * 100).toFixed(2) : '0.00';
        };

        campoVenda.addEventListener('input', recalcular);
        campoLucro.addEventListener('input', recalcular);

        // preenche as médias de venda do produto nesta loja
        const preencherMedias = async () => {
          const { data } = await sb.from('produto_vendas_mensais')
            .select('ano, mes, quantidade')
            .eq('loja_id', atual.id)
            .eq('produto_id', produtoId);

          const linhas = data || [];
          const meses = new Set(linhas.map((l) => `${l.ano}-${l.mes}`)).size;
          const total = linhas.reduce((s, l) => s + (Number(l.quantidade) || 0), 0);

          corpo.querySelector('#media-mensal').value = (meses ? total / meses : 0).toFixed(3);
          corpo.querySelector('#media-diaria').value = (meses ? total / (meses * 30) : 0).toFixed(3);
        };

        preencherMedias();

        // aba Cadastro: uma linha por loja (Loja - % Marckup Cadastro -
        // % Margem Praticada), valores da análise mais recente do produto
        // em cada loja; só a loja clicada fica editável
        let cadastroAtual = null;
        const preencherCadastro = async () => {
          const alvoCadastro = corpo.querySelector('#cadastro-lojas');
          if (!alvoCadastro) return;
          const { data: vinculos } = await sb.from('produto_por_estabelecimento')
            .select('loja_id, preco_online')
            .eq('produto_id', produtoId);
          const precoPorLoja = new Map(
            (vinculos || []).map((v) => [v.loja_id, v.preco_online]));
          const linhas = await Promise.all(lojas.map(async (loja) => ({
            loja,
            linha: await analiseCadastro(loja.id, produtoId).catch(() => null),
            precoOnline: precoPorLoja.get(loja.id),
          })));
          const fmt = (v) => (v == null ? '—' : Number(v).toFixed(2));
          alvoCadastro.innerHTML = `
            <div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr;gap:12px;
                        font-weight:600;margin-bottom:6px">
              <span>Loja</span><span>Preço On-Line (R$)</span>
              <span>% Marckup Cadastro</span><span>% Margem Praticada</span>
            </div>
            ${linhas.map(({ loja, linha, precoOnline }) => {
              const selecionada = atual && loja.id === atual.id;
              const editavel = selecionada && linha;
              const estilo = editavel ? 'font-weight:600'
                : 'background:#f1f5f9;font-weight:600';
              const estiloPreco = selecionada ? 'font-weight:600'
                : 'background:#f1f5f9;font-weight:600';
              return `<div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr;
                          gap:12px;align-items:center;margin-bottom:8px">
                <span>${ui.esc(loja.nome)}${selecionada ? ' (selecionada)' : ''}</span>
                <input ${selecionada ? 'id="cad-preco-online" type="number" step="0.01"'
                                     : 'type="text" readonly'}
                       value="${fmt(precoOnline)}" style="${estiloPreco}">
                <input ${editavel ? 'id="cad-marckup" type="number" step="0.01"'
                                  : 'type="text" readonly'}
                       value="${fmt(linha?.margem_lucro)}" style="${estilo}">
                <input ${editavel ? 'id="cad-margem" type="number" step="0.01"'
                                  : 'type="text" readonly'}
                       value="${fmt(linha?.margem_praticada)}" style="${estilo}">
              </div>`;
            }).join('')}`;
          const daLoja = linhas.find(({ loja }) => atual && loja.id === atual.id);
          cadastroAtual = daLoja?.linha
            ? { id: daLoja.linha.id,
                marckup: daLoja.linha.margem_lucro,
                margem: daLoja.linha.margem_praticada }
            : null;
          prec.sincronizar(null, markupDoCadastro(daLoja?.linha));
        };

        preencherCadastro();

        // posiciona no mês/ano mais recente que tenha dados
        const irParaUltimoMes = async () => {
          const { data } = await sb.from('produto_vendas_mensais')
            .select('ano, mes')
            .eq('loja_id', atual.id)
            .eq('produto_id', produtoId)
            .order('ano', { ascending: false })
            .order('mes', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (data) {
            corpo.querySelector('#ano').value = data.ano;
            corpo.querySelector('#mes').value = String(data.mes);
          }
        };

        // carrega o mês atual, se existir
        const carregarMes = async () => {
          const ano = Number(corpo.querySelector('#ano').value) || anoAtual;
          const mes = Number(corpo.querySelector('#mes').value) || mesAtual;

          const { data } = await sb.from('produto_vendas_mensais')
            .select('quantidade, valor_venda, valor_lucro, quantidade_comprada, valor_compra')
            .eq('loja_id', atual.id)
            .eq('produto_id', produtoId)
            .eq('ano', ano)
            .eq('mes', mes)
            .maybeSingle();

          let quantidade = Number(data?.quantidade ?? 0);

          // sem registro detalhado: usa a quantidade do relatório 219 (agregado)
          if (!data) {
            const coluna = `mes_${String(mes).padStart(2, '0')}`;
            const { data: agregado } = await sb
              .from('produto_estoque_vendas_mensais')
              .select(`quantidade:${coluna}`)
              .eq('loja_id', atual.id)
              .eq('produto_id', produtoId)
              .eq('ano', ano)
              .maybeSingle();

            quantidade = Number(agregado?.quantidade ?? 0);
          }

          corpo.querySelector('#quantidade-vendida').value = quantidade;
          compraDasNotas(atual.id, produtoId, ano, mes).then((compra) => {
            corpo.querySelector('#quantidade-comprada').value =
              compra.quantidade.toFixed(3);
            corpo.querySelector('#valor-compra').value =
              compra.valor.toFixed(2);
          }).catch(() => {});
          campoVenda.value = data?.valor_venda ?? 0;
          campoLucro.value = data?.valor_lucro ?? 0;
          recalcular();

          totaisDoProduto(atual.id, produtoId)
            .then((totais) => preencherTotais(corpo, totais))
            .catch(() => {});

          const campoReposicao = corpo.querySelector('#custo-reposicao');
          const campoCompra = corpo.querySelector('#custo-compra');

          if (campoReposicao && campoCompra
            && !Number(campoReposicao.value) && !Number(campoCompra.value)) {
            custosDaAnalise(atual.id, produtoId).then((custos) => {
              if (!Number(campoReposicao.value)) {
                campoReposicao.value = custos.reposicao.toFixed(2);
              }
              if (!Number(campoCompra.value)) {
                campoCompra.value = custos.ultimaCompra.toFixed(2);
              }
            }).catch(() => {});
          }
        };

        corpo.querySelector('#ano').addEventListener('change', carregarMes);
        corpo.querySelector('#mes').addEventListener('change', carregarMes);
        irParaUltimoMes().then(carregarMes);

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const estoque = Number(corpo.querySelector('#estoque').value) || 0;
          const campoPrecoCadastro = corpo.querySelector('#cad-preco-online');
          const precoOnline = campoPrecoCadastro
            ? Number(campoPrecoCadastro.value) || 0
            : Number(corpo.querySelector('#preco-online').value) || 0;
          const precoOffline = Number(corpo.querySelector('#preco-offline').value) || 0;
          const custoReposicao = Number(corpo.querySelector('#custo-reposicao').value) || 0;
          const custoCompra = Number(corpo.querySelector('#custo-compra').value) || 0;
          const ano = Number(corpo.querySelector('#ano').value) || anoAtual;
          const mes = Number(corpo.querySelector('#mes').value) || mesAtual;
          const quantidade = Number(corpo.querySelector('#quantidade-vendida').value) || 0;
          const vendaValor = Number(campoVenda.value) || 0;
          const lucroValor = Number(campoLucro.value) || 0;
          const margem = Number(campoMargem.value) || 0;

          try {
            await atualizar('produto_por_estabelecimento', vinculo.id, {
              estoque, ano, mes,
              quantidade_vendida: quantidade,
              preco_online: precoOnline,
              preco_offline: precoOffline,
              custo_reposicao: custoReposicao,
              custo_ultima_compra: custoCompra,
              atualizado_em: new Date().toISOString(),
            });

            const { data: existente } = await sb.from('produto_vendas_mensais')
              .select('id')
              .eq('loja_id', atual.id)
              .eq('produto_id', produtoId)
              .eq('ano', ano)
              .eq('mes', mes)
              .maybeSingle();

            const registro = {
              loja_id: atual.id,
              produto_id: produtoId,
              ano,
              mes,
              quantidade,
              valor_venda: vendaValor,
              valor_lucro: lucroValor,
              percentual_lucro: margem,
            };

            if (existente?.id) {
              await atualizar('produto_vendas_mensais', existente.id, registro);
            } else {
              await criar('produto_vendas_mensais', registro);
            }

            if (cadastroAtual?.id) {
              const marckup = Number(corpo.querySelector('#cad-marckup')?.value);
              const margemCad = Number(corpo.querySelector('#cad-margem')?.value);
              const mudou = (Number.isFinite(marckup)
                  && marckup !== Number(cadastroAtual.marckup))
                || (Number.isFinite(margemCad)
                  && margemCad !== Number(cadastroAtual.margem));
              if (mudou) {
                await atualizar('preco_analises', cadastroAtual.id, {
                  margem_lucro: marckup,
                  margem_praticada: margemCad,
                });
              }
            }

            ui.toast('Registro atualizado.');
            fechar();
            ctx.recarregar();
          } catch (erro) { ui.toast(erro.message, 'erro'); }
        });
      });
    }

    for (const b of alvo.querySelectorAll('[data-remover]')) {
      b.addEventListener('click', async () => {
        if (!window.confirm('Remover este produto do estabelecimento?')) return;
        try {
          await excluir('produto_por_estabelecimento', b.dataset.remover);
          ui.toast('Produto removido.');
          await contarDaLoja(atual.id);
          desenharLojas();
          carregar(true);
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }
  }

  botaoMais.addEventListener('click', () => {
    botaoMais.disabled = true;
    carregar(false).finally(() => { botaoMais.disabled = false; });
  });

  let temporizador = null;
  filtro.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termo = filtro.value.trim();
      if (campo === 'estabelecimento') {
        desenharLojas();
      } else {
        carregar(true);
      }
    }, 350);
  });

  situacaoSelect.addEventListener('change', () => {
    situacao = situacaoSelect.value;
    carregar(true);
  });

  campoSelect.addEventListener('change', () => {
    campo = campoSelect.value;
    filtro.placeholder = campo === 'estabelecimento'
      ? 'nome do estabelecimento'
      : 'SKU, EAN ou descrição';
    if (termo) {
      if (campo === 'estabelecimento') {
        desenharLojas();
      } else {
        desenharLojas();
        carregar(true);
      }
    }
  });

  raiz.querySelector('#adicionar')?.addEventListener('click', async () => {
    const vinculados = new Set(
      carregados.map((v) => v.produtos?.id).filter(Boolean));
    let escolhido = null;

    const { fechar, corpo } = ui.modal({
      titulo: 'Adicionar produto',
      largura: '720px',
      corpo: `
        <div class="abas-modal" role="tablist">
          <button type="button" class="aba-modal ativa" data-aba="basicos"
            role="tab" aria-selected="true">Dados Básicos</button>
          <button type="button" class="aba-modal" data-aba="anomes"
            role="tab" aria-selected="false">Dados Por Ano e Mês</button>
          <button type="button" class="aba-modal" data-aba="precificacao"
            role="tab" aria-selected="false">Precificação</button>
        </div>

        <div class="painel-modal" id="painel-basicos">
          <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
            <input type="search" id="busca" autofocus placeholder="digite para procurar"></label>
          <div id="resultados" style="max-height:260px;overflow:auto;margin-top:8px"></div>
          <div class="sub" id="selecionado" style="margin-top:8px"></div>
          <div class="grade grade-2" style="margin-top:10px">
            <label class="campo"><span>Estoque Atual</span>
              <input id="estoque" type="number" step="0.001" value="0"></label>
            <label class="campo"><span>QTD Venda Média Diária</span>
              <input id="media-diaria" type="number" step="0.001" value="0"
                     readonly style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>QTD Venda Média Por Mês</span>
              <input id="media-mensal" type="number" step="0.001" value="0"
                     readonly style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Preço On-Line (R$)</span>
              <input id="novo-preco-online" type="number" step="0.01" value="0"></label>
            <label class="campo"><span>Preço Off-Line (R$)</span>
              <input id="novo-preco-offline" type="number" step="0.01" value="0"></label>
            <label class="campo"><span>Custo de Reposição (R$)</span>
              <input id="novo-custo-reposicao" type="number" step="0.01" value="0"></label>
            <label class="campo"><span>Custo Última Compra (R$)</span>
              <input id="novo-custo-compra" type="number" step="0.01" value="0"></label>
          </div>
          <div class="grade grade-2" style="margin-top:12px;padding-top:12px;border-top:1px dashed #cbd5e1">
            <label class="campo"><span>Quantidade Total Vendida</span>
              <input id="tot-qtd" type="number" step="0.001" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Valor Total Venda (R$)</span>
              <input id="tot-venda" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Valor Total Lucro (R$)</span>
              <input id="tot-lucro" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Valor Total Custo (R$)</span>
              <input id="tot-custo" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>% MARGEM Total</span>
              <input id="tot-margem" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>% MARKUP Total</span>
              <input id="tot-markup" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Preço Médio Venda Total (R$)</span>
              <input id="tot-preco-medio" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Total Quantidade Comprada</span>
              <input id="tot-qtd-comprada" type="number" step="0.001" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
            <label class="campo"><span>Total Valor Compra (R$)</span>
              <input id="tot-valor-compra" type="number" step="0.01" value="0" readonly
                     style="background:#f1f5f9;font-weight:600"></label>
          </div>
        </div>

        <div class="painel-modal oculto" id="painel-anomes">
          <div class="grade grade-2">
          <label class="campo"><span>Ano</span>
            <input id="ano" type="number" step="1" min="2000" max="2100"
                   value="${new Date().getFullYear()}"></label>
          <label class="campo"><span>Mês</span>
            <select id="mes">
              ${['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
                 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
                .map((nome, i) => `<option value="${i + 1}"${
                  i + 1 === new Date().getMonth() + 1 ? ' selected' : ''}>${nome}</option>`)
                .join('')}
            </select></label>
          <label class="campo"><span>Quantidade Comprada</span>
            <input id="quantidade-comprada" type="number" step="0.001" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
          <label class="campo"><span>Valor Compra (R$)</span>
            <input id="valor-compra" type="number" step="0.01" value="0" readonly
                         style="background:#f1f5f9;font-weight:600"></label>
          <label class="campo"><span>Quantidade Vendida</span>
            <input id="quantidade-vendida" type="number" step="0.001" value="0"></label>
          <label class="campo"><span>Valor Venda (R$)</span>
            <input id="valor-venda" type="number" step="0.01" value="0"></label>
          <label class="campo"><span>Valor Lucro (R$)</span>
            <input id="valor-lucro" type="number" step="0.01" value="0"></label>
          <label class="campo"><span>Valor Custo (R$)</span>
            <input id="valor-custo" type="number" step="0.01" value="0"
                   readonly style="background:#f1f5f9;font-weight:600"></label>
          <label class="campo"><span>% Margem</span>
            <input id="percentual-lucro" type="number" step="0.01" value="0"
                   readonly style="background:#f1f5f9;font-weight:600"></label>
          <label class="campo"><span>% Markup</span>
            <input id="percentual-markup" type="number" step="0.01" value="0"
                   readonly style="background:#f1f5f9;font-weight:600"></label>
          </div>
        </div>

        <div class="painel-modal oculto" id="painel-precificacao">
          ${painelPrecificacaoHtml()}
        </div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Adicionar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    for (const aba of corpo.querySelectorAll('.aba-modal')) {
      aba.addEventListener('click', () => {
        for (const b of corpo.querySelectorAll('.aba-modal')) {
          const ativa = b === aba;
          b.classList.toggle('ativa', ativa);
          b.setAttribute('aria-selected', String(ativa));
        }
        corpo.querySelector('#painel-basicos')
          .classList.toggle('oculto', aba.dataset.aba !== 'basicos');
        corpo.querySelector('#painel-anomes')
          .classList.toggle('oculto', aba.dataset.aba !== 'anomes');
        corpo.querySelector('#painel-precificacao')
          .classList.toggle('oculto', aba.dataset.aba !== 'precificacao');
        if (aba.dataset.aba === 'precificacao') {
          prec.sincronizar(
            Number(corpo.querySelector('#novo-custo-compra')?.value)
              || Number(corpo.querySelector('#novo-custo-reposicao')?.value) || 0,
            null);
        }
        if (aba.dataset.aba === 'basicos') {
          corpo.querySelector('#busca')?.focus();
        }
      });
    }

    const prec = ligarPrecificacao(corpo);
    const busca = corpo.querySelector('#busca');
    const resultados = corpo.querySelector('#resultados');
    const selecionado = corpo.querySelector('#selecionado');
    const botaoOk = corpo.querySelector('#ok');
    let temporizadorBusca = null;

    async function calcularMedias(produtoId) {
      const campoDiaria = corpo.querySelector('#media-diaria');
      const campoMensal = corpo.querySelector('#media-mensal');
      if (!campoDiaria || !campoMensal) return;

      try {
        const { data } = await sb.from('produto_vendas_mensais')
          .select('ano, mes, quantidade')
          .eq('loja_id', atual.id)
          .eq('produto_id', produtoId);

        const linhas = data || [];
        const meses = new Set(linhas.map((l) => `${l.ano}-${l.mes}`)).size;
        const total = linhas.reduce((s, l) => s + (Number(l.quantidade) || 0), 0);

        const mediaMensal = meses ? total / meses : 0;
        const mediaDiaria = meses ? total / (meses * 30) : 0;

        campoMensal.value = mediaMensal.toFixed(3);
        campoDiaria.value = mediaDiaria.toFixed(3);
      } catch (erro) {
        campoMensal.value = '0.000';
        campoDiaria.value = '0.000';
      }
    }

    const campoVenda = corpo.querySelector('#valor-venda');
    const campoLucro = corpo.querySelector('#valor-lucro');
    const campoPercentual = corpo.querySelector('#percentual-lucro');
    const campoCusto = corpo.querySelector('#valor-custo');
    const campoMarkup = corpo.querySelector('#percentual-markup');

    const calcularPercentual = () => {
      const venda = Number(campoVenda.value) || 0;
      const lucro = Number(campoLucro.value) || 0;
      const custo = venda - lucro;

      campoCusto.value = custo.toFixed(2);
      campoPercentual.value = venda > 0
        ? ((lucro / venda) * 100).toFixed(2)
        : '0.00';
      campoMarkup.value = custo > 0
        ? ((lucro / custo) * 100).toFixed(2)
        : '0.00';
    };

    campoVenda.addEventListener('input', calcularPercentual);
    campoLucro.addEventListener('input', calcularPercentual);

    async function procurar(t) {
      const texto = t.trim();
      if (texto.length < 2) {
        resultados.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
        return;
      }

      resultados.innerHTML = '<p class="sub">Procurando…</p>';
      try {
        const achados = await listar('produtos', {
          select: 'id, sku, ean, descricao, unidade',
          busca: texto, ordem: 'sku', limite: 25,
        });

        const livres = achados.filter((p) => !vinculados.has(p.id));
        if (!livres.length) {
          resultados.innerHTML = '<p class="sub">Nenhum produto encontrado (ou já vinculado a esta loja).</p>';
          return;
        }

        resultados.innerHTML = `<div class="tabela-rolagem"><table>
          <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th></th></tr></thead>
          <tbody>
            ${livres.map((p) => `<tr>
              <td class="mono">${ui.esc(p.sku || '')}</td>
              <td class="mono">${ui.esc(p.ean || '—')}</td>
              <td>${ui.esc(p.descricao || '')}</td>
              <td><button type="button" class="botao-pequeno"
                    data-escolher="${ui.esc(p.id)}">Selecionar</button></td>
            </tr>`).join('')}
          </tbody>
        </table></div>`;

        for (const b of resultados.querySelectorAll('[data-escolher]')) {
          b.addEventListener('click', () => {
            escolhido = livres.find((p) => p.id === b.dataset.escolher);
            selecionado.innerHTML = escolhido
              ? `<strong>Selecionado:</strong> ${ui.esc(escolhido.sku)} — ${ui.esc(escolhido.descricao)}`
              : '';
            botaoOk.disabled = !escolhido;
            if (escolhido) {
              calcularMedias(escolhido.id);
              totaisDoProduto(atual.id, escolhido.id)
                .then((totais) => preencherTotais(corpo, totais))
                .catch(() => {});

              custosDaAnalise(atual.id, escolhido.id).then((custos) => {
                const reposicao = corpo.querySelector('#novo-custo-reposicao');
                const compra = corpo.querySelector('#novo-custo-compra');
                if (reposicao && !Number(reposicao.value)) {
                  reposicao.value = custos.reposicao.toFixed(2);
                }
                if (compra && !Number(compra.value)) {
                  compra.value = custos.ultimaCompra.toFixed(2);
                }
                prec.sincronizar(
                  Number(compra?.value) || Number(reposicao?.value) || 0, null);
              }).catch(() => {});
              analiseCadastro(atual.id, escolhido.id)
                .then((linha) => prec.sincronizar(null, markupDoCadastro(linha)))
                .catch(() => {});
            }
          });
        }
      } catch (erro) {
        resultados.innerHTML = `<p class="sub">${ui.esc(erro.message)}</p>`;
      }
    }

    busca.addEventListener('input', () => {
      botaoOk.disabled = true;
      selecionado.innerHTML = '';
      escolhido = null;
      prec.reiniciar();
      clearTimeout(temporizadorBusca);
      temporizadorBusca = setTimeout(() => procurar(busca.value), 350);
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (!escolhido) return ui.toast('Escolha um produto.', 'erro');
      botaoOk.disabled = true;
      try {
        const anoInformado = Number(corpo.querySelector('#ano').value)
          || new Date().getFullYear();
        const mesInformado = Number(corpo.querySelector('#mes').value)
          || (new Date().getMonth() + 1);
        const quantidade = Number(corpo.querySelector('#quantidade-vendida').value) || 0;
        const valorVenda = Number(campoVenda.value) || 0;
        const valorLucro = Number(campoLucro.value) || 0;
        const percentual = Number(campoPercentual.value) || 0;

        await criar('produto_por_estabelecimento', {
          loja_id: atual.id,
          produto_id: escolhido.id,
          estoque: Number(corpo.querySelector('#estoque').value) || 0,
          preco_online: Number(corpo.querySelector('#novo-preco-online').value) || 0,
          preco_offline: Number(corpo.querySelector('#novo-preco-offline').value) || 0,
          custo_reposicao: Number(corpo.querySelector('#novo-custo-reposicao').value) || 0,
          custo_ultima_compra: Number(corpo.querySelector('#novo-custo-compra').value) || 0,
          ano: anoInformado,
          mes: mesInformado,
          quantidade_vendida: quantidade,
        });

        // grava (ou atualiza) o mês na tabela de vendas mensais
        const { data: existente } = await sb.from('produto_vendas_mensais')
          .select('id')
          .eq('loja_id', atual.id)
          .eq('produto_id', escolhido.id)
          .eq('ano', anoInformado)
          .eq('mes', mesInformado)
          .maybeSingle();

        const registro = {
          loja_id: atual.id,
          produto_id: escolhido.id,
          ano: anoInformado,
          mes: mesInformado,
          quantidade,
          valor_venda: valorVenda,
          valor_lucro: valorLucro,
          percentual_lucro: percentual,
        };

        if (existente?.id) {
          await atualizar('produto_vendas_mensais', existente.id, registro);
        } else {
          await criar('produto_vendas_mensais', registro);
        }
        fechar();
        ui.toast('Produto adicionado ao estabelecimento.');
        await contarDaLoja(atual.id);
        desenharLojas();
        carregar(true);
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  });

  await Promise.all(lojas.map((l) => contarDaLoja(l.id)));
  desenharLojas();
  await carregar(true);
}
