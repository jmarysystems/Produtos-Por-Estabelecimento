// Estoque Atual e Quantidade Vendida por Mês por Estabelecimento.
import { sb, sessao, meuPerfil, entrar, sair } from './api.js?v=20261205g';
import { SISTEMA } from './config.js?v=20261205g';
import * as ui from './ui.js?v=20261205g';

const app = document.getElementById('app');
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const PAGINA = 100;

let lojas = [];
let lojaId = '';
let ano = String(new Date().getFullYear());
let busca = '';
let situacao = 'ativos';
let categoriaFiltro = '';
let subcategoriaFiltro = '';
let familiaFiltro = '';
let itens = [];
let total = 0;
let pedido = 0;

const numero = (v, casas = 3) => (Number(v) || 0).toLocaleString('pt-BR', {
  minimumFractionDigits: casas, maximumFractionDigits: casas,
});

function telaLogin(mensagem = '') {
  app.innerHTML = `
    <div class="tela-login">
      <form class="cartao-login" id="form-login">
        <div class="marca"><span class="marca-icone">▣</span>${ui.esc(SISTEMA)}</div>
        <h1>Entrar</h1>
        <p class="sub">Acesso com CPF/CNPJ e senha.</p>
        ${mensagem ? `<div class="erro">${ui.esc(mensagem)}</div>` : ''}
        <label class="campo"><span>CPF/CNPJ ou e-mail</span>
          <input name="documento" autocomplete="username" required autofocus></label>
        <label class="campo"><span>Senha</span>
          <input name="senha" type="password" autocomplete="current-password" required></label>
        <button class="botao-primario" style="width:100%" type="submit">Entrar</button>
      </form>
    </div>`;

  const form = document.getElementById('form-login');
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = form.querySelector('button');
    botao.disabled = true;
    botao.textContent = 'Entrando…';
    try {
      await entrar(form.documento.value, form.senha.value);
      await iniciar();
    } catch (erro) {
      await sair();
      telaLogin(erro.message);
    }
  });
}

function anos() {
  const atual = new Date().getFullYear();
  const lista = [];
  for (let a = atual - 2; a <= atual + 1; a += 1) lista.push(a);
  return lista;
}

function desenharTela() {
  app.innerHTML = `
    <div class="topo-app">
      <header class="topo-nav">
        <div class="topo-marca">
          <span class="topo-icone">▦</span>
          <span>${ui.esc(SISTEMA)}</span>
        </div>
        <nav class="topo-menu">
          <a class="topo-item ativo" href="index.html#/inicio">
            <span class="icone">▤</span>Estoque Atual e Vendas por Mês</a>
        </nav>
        <div class="topo-usuario">
          <span id="quem"></span>
          <button type="button" id="sair">Sair</button>
        </div>
      </header>

      <main class="topo-conteudo">
        <div class="cartao" style="margin-bottom:16px">
          <div class="abas-filtro" role="tablist">
            <button type="button" class="aba-filtro ativa" data-aba="basicos"
              role="tab" aria-selected="true">Dados Básicos</button>
            <button type="button" class="aba-filtro" data-aba="categorias"
              role="tab" aria-selected="false">Categorias</button>
            <button type="button" class="aba-filtro" data-aba="analise"
              role="tab" aria-selected="false">Análise</button>
            <button type="button" class="aba-filtro" data-aba="analise-precos-lojas"
              role="tab" aria-selected="false">Análise de Preço de Venda (Lojas)</button>
          </div>

          <div class="grade grade-3 painel-filtro" id="aba-basicos" style="max-width:1400px">
            <label class="campo"><span>Loja</span>
              <select id="loja"></select></label>
            <label class="campo"><span>Ano</span>
              <select id="ano"></select></label>
            <label class="campo"><span>Situação</span>
              <select id="situacao">
                <option value="ativos" selected>Ativos</option>
                <option value="inativos">Inativos</option>
                <option value="todos">Todos</option>
              </select></label>
            <label class="campo"><span>Filtrar</span>
              <input type="search" id="busca" placeholder="SKU, EAN ou descrição"></label>
          </div>

          <div class="grade grade-3 painel-filtro oculto" id="aba-categorias"
            style="max-width:1400px">
            <label class="campo"><span>Categoria</span>
              <select id="filtro-categoria">
                <option value="">Todas</option>
              </select></label>
            <label class="campo"><span>Subcategoria</span>
              <select id="filtro-subcategoria">
                <option value="">Todas</option>
              </select></label>
            <label class="campo"><span>Família</span>
              <input type="search" id="filtro-familia" list="lista-familias"
                     placeholder="digite ou escolha">
              <datalist id="lista-familias"></datalist></label>
          </div>

          <div class="painel-filtro oculto" id="aba-analise">
            <div class="linha-acoes">
              <button type="button" class="botao-pequeno" id="rupturas">
                Análise de Ruptura e Transferência(Ativos)</button>
              <button type="button" class="botao-pequeno" id="rupturas-curva-a">
                Análise de Ruptura e Transferência(Ativos) - Curva A</button>
              <button type="button" class="botao-pequeno" id="espaco-saudavel">
                Sugestão do Encarte Espaço Saudável</button>
              <button type="button" class="botao-pequeno" id="analise-precos">
                Análise de Preço de Venda</button>
            </div>
            <p class="sub" style="margin:8px 2px 0">
              Os relatórios são publicados no GitHub e abrem em uma nova aba,
              prontos para compartilhar por link.
            </p>
          </div>

          <div class="painel-filtro oculto" id="aba-analise-precos-lojas">
            <div class="linha-acoes">
              <button type="button" class="botao-pequeno" id="analise-geral-html">
                Análise Geral de Preço de venda HTML</button>
              <button type="button" class="botao-pequeno" id="analise-geral-excel">
                Análise Geral de Preço de venda Excel</button>
            </div>
            <p class="sub" style="margin:8px 2px 0">
              Análise geral de preço de venda por loja, com margem, markup e
              oportunidades. Os relatórios usam os dados atuais do sistema, são
              publicados no GitHub (projeto temporário) e o HTML abre em uma
              nova aba; o Excel fica com o link para baixar.
            </p>
            <p class="sub" id="analise-geral-link" style="margin:8px 2px 0"></p>
          </div>
        </div>

        <div class="cartao">
          <div class="cartao-topo">
            <h2>Estoque Atual e Quantidade Vendida por Mês</h2>
            <div class="linha-acoes">
              <span class="sub" id="resumo"></span>
              <button type="button" class="botao-pequeno" id="imprimir">Imprimir</button>
            </div>
          </div>
          <div id="alvo"><div class="carregando">Carregando…</div></div>
        </div>
      </main>
    </div>`;

  for (const aba of app.querySelectorAll('.aba-filtro')) {
    aba.addEventListener('click', () => {
      for (const b of app.querySelectorAll('.aba-filtro')) {
        const ativa = b === aba;
        b.classList.toggle('ativa', ativa);
        b.setAttribute('aria-selected', String(ativa));
      }
      app.querySelector('#aba-basicos')
        .classList.toggle('oculto', aba.dataset.aba !== 'basicos');
      app.querySelector('#aba-analise')
        .classList.toggle('oculto', aba.dataset.aba !== 'analise');
      app.querySelector('#aba-analise-precos-lojas')
        .classList.toggle('oculto', aba.dataset.aba !== 'analise-precos-lojas');
      app.querySelector('#aba-categorias')
        .classList.toggle('oculto', aba.dataset.aba !== 'categorias');
    });
  }

  document.getElementById('sair').addEventListener('click', async () => {
    await sair();
    telaLogin('Você saiu.');
  });

  const selLoja = document.getElementById('loja');
  selLoja.innerHTML = lojas.map((l) =>
    `<option value="${ui.esc(l.id)}">${ui.esc(l.nome)}</option>`).join('');
  selLoja.value = lojaId;
  selLoja.addEventListener('change', () => { lojaId = selLoja.value; carregar(); });

  const selAno = document.getElementById('ano');
  selAno.innerHTML = anos().map((a) => `<option value="${a}">${a}</option>`).join('');
  selAno.value = ano;
  selAno.addEventListener('change', () => { ano = selAno.value; carregar(); });

  const selSituacao = document.getElementById('situacao');
  selSituacao.value = situacao;
  selSituacao.addEventListener('change', () => {
    situacao = selSituacao.value;
    carregar();
  });

  let temporizador = null;
  document.getElementById('busca').addEventListener('input', (ev) => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { busca = ev.target.value.trim(); carregar(); }, 350);
  });

  const selCategoria = document.getElementById('filtro-categoria');
  const selSubcategoria = document.getElementById('filtro-subcategoria');
  const campoFamilia = document.getElementById('filtro-familia');
  const listaFamilias = document.getElementById('lista-familias');

  selCategoria.addEventListener('change', () => {
    categoriaFiltro = selCategoria.value;
    carregar();
  });
  selSubcategoria.addEventListener('change', () => {
    subcategoriaFiltro = selSubcategoria.value;
    carregar();
  });

  let temporizadorFamilia = null;
  campoFamilia.addEventListener('input', () => {
    clearTimeout(temporizadorFamilia);
    temporizadorFamilia = setTimeout(() => {
      familiaFiltro = campoFamilia.value.trim();
      carregar();
    }, 350);
  });

  carregarOpcoesCategorias();

  async function carregarOpcoesCategorias() {
    const { data: categorias } = await sb.from('arm_categorias')
      .select('descricao').order('descricao');
    const { data: subcategorias } = await sb.from('arm_subcategorias')
      .select('descricao').order('descricao');
    const { data: familias } = await sb.from('arm_familias')
      .select('descricao').order('descricao').limit(6000);

    selCategoria.insertAdjacentHTML('beforeend',
      (categorias || []).map((c) =>
        `<option value="${ui.esc(c.descricao)}">${ui.esc(c.descricao)}</option>`).join(''));

    selSubcategoria.insertAdjacentHTML('beforeend',
      [...new Set((subcategorias || []).map((s) => s.descricao))]
        .map((nome) => `<option value="${ui.esc(nome)}">${ui.esc(nome)}</option>`).join(''));

    listaFamilias.innerHTML = [...new Set((familias || []).map((f) => f.descricao))]
      .map((nome) => `<option value="${ui.esc(nome)}"></option>`).join('');
  }

  document.getElementById('imprimir').addEventListener('click', imprimir);
  document.getElementById('rupturas').addEventListener('click',
    () => gerarRupturas(false));
  document.getElementById('rupturas-curva-a').addEventListener('click',
    () => gerarRupturas(true));
  document.getElementById('espaco-saudavel').addEventListener('click',
    gerarEspacoSaudavel);
  document.getElementById('analise-precos').addEventListener('click',
    () => analiseDePrecos());
  document.getElementById('analise-geral-html').addEventListener('click',
    () => gerarAnaliseGeralPrecosHTML());
  document.getElementById('analise-geral-excel').addEventListener('click',
    () => gerarAnaliseGeralPrecosExcel());
}


// --------------------------------------------------------- Análise de Preço de Venda
async function analiseDePrecos() {
  const botao = document.getElementById('analise-precos');
  if (!botao) return;

  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const { porLoja, resumo } = await coletarDadosPrecosGerais();
    const html = montarHtmlPrecos(porLoja, resumo);
    const link = await publicarTemporario(html, 'precos');
    await esperarPublicacao(link);
    ui.toast('Relatório publicado: ' + link);
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast('Não foi possível gerar o relatório (' + erro.message + ').', 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

// ------------------------------------------------- Análise Geral de Preço de Venda (Lojas)
// Coleta os dados de preço/custo de todas as lojas. A tabela produtos NÃO tem
// coluna de marca/fabricante (só id, sku, ean, descricao, unidade, ativo),
// por isso a marca não é coletada nos dados ao vivo.
async function coletarDadosPrecosGerais() {
  const { data: lojasLista } = await sb.from('arm_lojas')
    .select('id, nome').order('nome');

  const porLoja = {};
  const resumo = [];

  for (const loja of lojasLista || []) {
    const registros = await paginar(() => sb
      .from('produto_por_estabelecimento')
      .select('estoque, preco_online, preco_offline, custo_reposicao, '
        + 'custo_ultima_compra, produtos!inner(sku, ean, descricao, unidade, ativo)')
      .eq('loja_id', loja.id)
      .eq('produtos.ativo', true)
      .or('preco_online.gt.0,custo_ultima_compra.gt.0,custo_reposicao.gt.0'));

    const linhas = registros.map((r) => {
      const p = r.produtos || {};
      const preco = Number(r.preco_online) || 0;
      const custoCompra = Number(r.custo_ultima_compra) || 0;
      const custoReposicao = Number(r.custo_reposicao) || 0;
      const custo = custoCompra || custoReposicao;

      const margem = preco ? ((preco - custo) / preco) * 100 : 0;
      const markup = custo ? ((preco - custo) / custo) * 100 : 0;

      return [
        p.sku || '',
        p.descricao || '',
        p.unidade || '',
        Number(r.estoque) || 0,
        preco,
        Number(r.preco_offline) || 0,
        custoReposicao,
        custoCompra,
        Number(margem.toFixed(2)),
        Number(markup.toFixed(2)),
        p.ean || '',
      ];
    });

    porLoja[loja.nome] = linhas;

    const vendaPotencial = linhas.reduce(
      (s, l) => s + (l[3] > 0 ? l[3] * l[4] : 0), 0);
    const custoTotal = linhas.reduce(
      (s, l) => s + (l[3] > 0 ? l[3] * l[7] : 0), 0);

    resumo.push({
      loja: loja.nome,
      itens: linhas.length,
      semPreco: linhas.filter((l) => !l[4]).length,
      margemNegativa: linhas.filter((l) => l[4] > 0 && l[8] < 0).length,
      vendaPotencial,
      custoTotal,
      margemMedia: vendaPotencial
        ? ((vendaPotencial - custoTotal) / vendaPotencial) * 100 : 0,
    });
  }

  return { porLoja, resumo };
}

function analisarPrecosGerais(porLoja) {
  const todos = [];
  Object.keys(porLoja || {}).forEach((loja) => {
    (porLoja[loja] || []).forEach((l) => {
      const custo = l[7] || l[6] || 0;
      todos.push({
        loja,
        sku: l[0] || '',
        descricao: l[1] || '',
        unidade: l[2] || '',
        estoque: Number(l[3]) || 0,
        preco: Number(l[4]) || 0,
        precoOffline: Number(l[5]) || 0,
        custoReposicao: Number(l[6]) || 0,
        custoCompra: Number(l[7]) || 0,
        custo,
        margem: Number(l[8]) || 0,
        markup: Number(l[9]) || 0,
        ean: l[10] || '',
      });
    });
  });

  const comEstoque = todos.filter((t) => t.estoque > 0);
  const totVenda = comEstoque.reduce((s, t) => s + t.estoque * t.preco, 0);
  const totCusto = comEstoque.reduce((s, t) => s + t.estoque * t.custo, 0);
  const margemPonderada = totVenda
    ? ((totVenda - totCusto) / totVenda) * 100 : 0;

  const distribuicao = {
    prejuizo: 0, '0-10': 0, '10-20': 0, '20-30': 0, '30-50': 0, '>=50': 0,
    semPreco: 0, semCusto: 0,
  };
  todos.forEach((t) => {
    if (!t.preco) { distribuicao.semPreco += 1; return; }
    if (!t.custo) { distribuicao.semCusto += 1; return; }
    if (t.margem < 0) distribuicao.prejuizo += 1;
    else if (t.margem < 10) distribuicao['0-10'] += 1;
    else if (t.margem < 20) distribuicao['10-20'] += 1;
    else if (t.margem < 30) distribuicao['20-30'] += 1;
    else if (t.margem < 50) distribuicao['30-50'] += 1;
    else distribuicao['>=50'] += 1;
  });

  const prejuizo = todos
    .filter((t) => t.preco > 0 && t.margem < 0)
    .map((t) => ({
      ...t,
      prejuizoUnidade: t.custo - t.preco,
      prejuizoEstoque: t.estoque > 0 ? t.estoque * (t.custo - t.preco) : 0,
    }))
    .sort((a, b) => b.prejuizoEstoque - a.prejuizoEstoque || a.margem - b.margem);

  const precoZerado = todos
    .filter((t) => !t.preco && t.custo > 0 && t.estoque > 0)
    .map((t) => ({ ...t, valorEstoqueCusto: t.estoque * t.custo }))
    .sort((a, b) => b.valorEstoqueCusto - a.valorEstoqueCusto);

  const semCusto = todos
    .filter((t) => !t.custoCompra)
    .map((t) => ({
      ...t,
      valorEstoqueVenda: t.estoque > 0 ? t.estoque * t.preco : 0,
    }))
    .sort((a, b) => b.valorEstoqueVenda - a.valorEstoqueVenda
      || b.preco - a.preco);

  const margemBaixa = todos
    .filter((t) => t.preco > 0 && t.custo > 0 && t.margem >= 0 && t.margem < 20)
    .map((t) => {
      const precoAlvo25 = t.custo / 0.75;
      const precoAlvo30 = t.custo / 0.70;
      return {
        ...t,
        precoAlvo25,
        precoAlvo30,
        ganhoUnidade25: precoAlvo25 - t.preco,
        ganhoEstoque25: t.estoque > 0
          ? t.estoque * (precoAlvo25 - t.preco) : 0,
      };
    })
    .sort((a, b) => b.ganhoEstoque25 - a.ganhoEstoque25);

  const custoSubindo = todos
    .filter((t) => t.custoCompra > 0 && t.custoReposicao > t.custoCompra)
    .map((t) => ({
      ...t,
      variacaoCustoPct: ((t.custoReposicao - t.custoCompra) / t.custoCompra) * 100,
      margemReposicao: t.preco
        ? ((t.preco - t.custoReposicao) / t.preco) * 100 : 0,
    }))
    .sort((a, b) => b.variacaoCustoPct - a.variacaoCustoPct);

  const porSku = {};
  todos.forEach((t) => {
    const chave = t.sku || t.ean || t.descricao;
    if (!chave) return;
    if (!porSku[chave]) porSku[chave] = [];
    porSku[chave].push(t);
  });
  const divergencia = Object.keys(porSku)
    .map((chave) => {
      const itens = porSku[chave].filter((t) => t.preco > 0);
      if (itens.length < 2) return null;
      const precos = itens.map((t) => t.preco);
      const menor = Math.min(...precos);
      const maior = Math.max(...precos);
      if (maior === menor) return null;
      const melhor = itens.reduce((a, b) => (b.margem > a.margem ? b : a), itens[0]);
      return {
        sku: itens[0].sku || '',
        ean: itens[0].ean || '',
        descricao: itens[0].descricao || '',
        unidade: itens[0].unidade || '',
        loja: melhor.loja,
        menorPreco: menor,
        maiorPreco: maior,
        amplitude: maior - menor,
        amplitudePct: ((maior - menor) / menor) * 100,
        melhorMargem: melhor.margem,
        lojaMelhorMargem: melhor.loja,
        lojasPrecos: itens.map((t) => `${t.loja}: R$ ${t.preco.toFixed(2)}`).join(' · '),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.amplitudePct - a.amplitudePct);

  const margemAlta = todos
    .filter((t) => t.preco > 0 && t.custo > 0 && t.margem >= 50)
    .map((t) => ({
      ...t,
      valorEstoqueVenda: t.estoque > 0 ? t.estoque * t.preco : 0,
    }))
    .sort((a, b) => b.valorEstoqueVenda - a.valorEstoqueVenda);

  const estoqueNegativo = todos
    .filter((t) => t.estoque < 0)
    .sort((a, b) => a.estoque - b.estoque);

  return {
    geradoEm: new Date().toISOString(),
    totais: {
      itens: todos.length,
      comPreco: todos.filter((t) => t.preco > 0).length,
      comCusto: todos.filter((t) => t.custo > 0).length,
      comEstoquePos: comEstoque.length,
      estoqueNegativo: estoqueNegativo.length,
      valorEstoqueVenda: totVenda,
      valorEstoqueCusto: totCusto,
      margemPonderada,
      prejuizoEstoque: prejuizo
        .reduce((s, t) => s + t.prejuizoEstoque, 0),
    },
    distribuicao,
    listas: {
      prejuizo, precoZerado, semCusto, margemBaixa,
      custoSubindo, divergencia, margemAlta, estoqueNegativo,
    },
  };
}

function montarHtmlAnaliseGeralPrecos(porLoja, resumo, analise) {
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nf = (v, d = 2) => Number(v || 0).toLocaleString('pt-BR',
    { minimumFractionDigits: d, maximumFractionDigits: d });
  const mi = (v) => Number(v || 0).toLocaleString('pt-BR',
    { maximumFractionDigits: 0 });
  const LIMITE = 3000;

  const colunas = (linhas, defs) => `<table><thead><tr>${defs.map((d) => `<th${d.n ? ' class="n"' : ''}>${d.t}</th>`).join('')}</tr></thead><tbody>${linhas.slice(0, LIMITE).map((l) => `<tr>${defs.map((d) => `<td${d.n ? ' class="n"' : ''}>${d.v(l)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  const base = [
    { t: 'Loja', v: (l) => esc(l.loja) },
    { t: 'SKU', v: (l) => esc(l.sku) },
    { t: 'Descrição', v: (l) => esc(l.descricao) },
    { t: 'Un.', v: (l) => esc(l.unidade) },
    { t: 'Estoque', n: 1, v: (l) => nf(l.estoque, 3) },
    { t: 'Preço', n: 1, v: (l) => nf(l.preco) },
    { t: 'Custo Reposição', n: 1, v: (l) => nf(l.custoReposicao) },
    { t: 'Custo Últ. Compra', n: 1, v: (l) => nf(l.custoCompra) },
    { t: '% Margem', n: 1, v: (l) => nf(l.margem) + '%' },
    { t: '% Markup', n: 1, v: (l) => nf(l.markup) + '%' },
  ];

  const secoes = [
    {
      id: 'prejuizo', rotulo: 'Prejuízo',
      linhas: analise.listas.prejuizo,
      nota: 'Venda abaixo do último custo. Ordenado pelo prejuízo em estoque.',
      defs: base.concat([
        { t: 'Prejuízo / un.', n: 1, v: (l) => nf(l.prejuizoUnidade) },
        { t: 'Prejuízo em estoque', n: 1, v: (l) => nf(l.prejuizoEstoque) },
      ]),
    },
    {
      id: 'preco-zerado', rotulo: 'Preço zerado',
      linhas: analise.listas.precoZerado,
      nota: 'Preço de venda zerado, com custo e estoque. Valor parado em estoque.',
      defs: base.concat([
        { t: 'Valor em estoque (custo)', n: 1, v: (l) => nf(l.valorEstoqueCusto) },
      ]),
    },
    {
      id: 'sem-custo', rotulo: 'Sem último custo',
      linhas: analise.listas.semCusto,
      nota: 'Sem custo da última compra — a margem exibida usa o custo de reposição quando existe; sem custo não há margem confiável.',
      defs: base,
    },
    {
      id: 'margem-baixa', rotulo: 'Margem baixa (0–20%)',
      linhas: analise.listas.margemBaixa,
      nota: 'Preço-alvo = custo / (1 − margem desejada). Ganho por unidade e em estoque ao chegar a 25% de margem, sem considerar perda de volume.',
      defs: base.concat([
        { t: 'Preço-alvo 25%', n: 1, v: (l) => nf(l.precoAlvo25) },
        { t: 'Preço-alvo 30%', n: 1, v: (l) => nf(l.precoAlvo30) },
        { t: 'Ganho / un. a 25%', n: 1, v: (l) => nf(l.ganhoUnidade25) },
        { t: 'Ganho em estoque a 25%', n: 1, v: (l) => nf(l.ganhoEstoque25) },
      ]),
    },
    {
      id: 'custo-subindo', rotulo: 'Custo subindo',
      linhas: analise.listas.custoSubindo,
      nota: 'Custo de reposição acima do custo da última compra — a margem cai na próxima compra se o preço não for revisto.',
      defs: base.concat([
        { t: 'Variação do custo', n: 1, v: (l) => nf(l.variacaoCustoPct) + '%' },
        { t: '% Margem (reposição)', n: 1, v: (l) => nf(l.margemReposicao) + '%' },
      ]),
    },
    {
      id: 'divergencia', rotulo: 'Divergência entre lojas',
      linhas: analise.listas.divergencia,
      nota: 'Mesmo SKU/EAN com preços diferentes entre lojas. Verifique cadastro, fator e embalagem antes de alinhar.',
      defs: [
        { t: 'SKU', v: (l) => esc(l.sku) },
        { t: 'Descrição', v: (l) => esc(l.descricao) },
        { t: 'Un.', v: (l) => esc(l.unidade) },
        { t: 'Menor preço', n: 1, v: (l) => nf(l.menorPreco) },
        { t: 'Maior preço', n: 1, v: (l) => nf(l.maiorPreco) },
        { t: 'Amplitude', n: 1, v: (l) => nf(l.amplitude) },
        { t: 'Amplitude %', n: 1, v: (l) => nf(l.amplitudePct) + '%' },
        { t: 'Melhor margem', n: 1, v: (l) => nf(l.melhorMargem) + '%' },
        { t: 'Loja da melhor margem', v: (l) => esc(l.lojaMelhorMargem) },
        { t: 'Preços por loja', v: (l) => esc(l.lojasPrecos) },
      ],
    },
    {
      id: 'margem-alta', rotulo: 'Margem alta (≥50%)',
      linhas: analise.listas.margemAlta,
      nota: 'Margem muito alta — conferir se é preço descolado, erro de cadastro ou oportunidade de volume.',
      defs: base.concat([
        { t: 'Valor em estoque (venda)', n: 1, v: (l) => nf(l.valorEstoqueVenda) },
      ]),
    },
    {
      id: 'estoque-negativo', rotulo: 'Estoque negativo',
      linhas: analise.listas.estoqueNegativo,
      nota: 'Estoque negativo indica divergência de cadastro ou de movimentação — conferir antes de usar o saldo.',
      defs: base,
    },
  ];

  const t = analise.totais;
  const d = analise.distribuicao;

  const resumoHtml = `<div class="cards">`
    + `<div class="card"><small>Produtos analisados</small><b>${mi(t.itens)}</b></div>`
    + `<div class="card"><small>Estoque a preço de venda</small><b>R$ ${nf(t.valorEstoqueVenda)}</b></div>`
    + `<div class="card"><small>Estoque a custo</small><b>R$ ${nf(t.valorEstoqueCusto)}</b></div>`
    + `<div class="card g"><small>Margem ponderada do estoque</small><b>${nf(t.margemPonderada)}%</b></div>`
    + `<div class="card r"><small>Prejuízo em estoque</small><b>R$ ${nf(t.prejuizoEstoque)}</b></div>`
    + `<div class="card a"><small>Sem preço</small><b>${mi(d.semPreco)}</b></div>`
    + `<div class="card"><small>Sem último custo</small><b>${mi(d.semCusto)}</b></div>`
    + `</div>`
    + `<div class="box"><table><thead><tr><th>Loja</th><th class="n">Itens</th><th class="n">Sem preço</th><th class="n">Margem negativa</th><th class="n">Estoque a venda</th><th class="n">Estoque a custo</th><th class="n">Margem média</th></tr></thead><tbody>`
    + resumo.map((r) => `<tr><td>${esc(r.loja)}</td><td class="n">${mi(r.itens)}</td><td class="n">${mi(r.semPreco)}</td><td class="n">${mi(r.margemNegativa)}</td><td class="n">${nf(r.vendaPotencial)}</td><td class="n">${nf(r.custoTotal)}</td><td class="n">${nf(r.margemMedia)}%</td></tr>`).join('')
    + `</tbody></table></div>`
    + `<h2>Distribuição de margem (último custo)</h2>`
    + `<div class="box"><table><thead><tr><th>Faixa</th><th class="n">Itens</th></tr></thead><tbody>`
    + [['Prejuízo (margem < 0%)', d.prejuizo], ['0 a < 10%', d['0-10']], ['10 a < 20%', d['10-20']], ['20 a < 30%', d['20-30']], ['30 a < 50%', d['30-50']], ['≥ 50%', d['>=50']], ['Sem preço', d.semPreco], ['Sem custo', d.semCusto]]
      .map(([rotulo, qtd]) => `<tr><td>${rotulo}</td><td class="n">${mi(qtd)}</td></tr>`).join('')
    + `</tbody></table></div>`
    + `<h2>Metodologia</h2><div class="box" style="padding:14px"><p>Último custo = custo da última compra. Margem % = (preço − custo) / preço × 100. Markup % = (preço − custo) / custo × 100. Quando não há custo da última compra, usa-se o custo de reposição para a margem; sem nenhum custo, não há margem confiável.</p><p>Preço-alvo para uma margem desejada = custo / (1 − margem desejada). O relatório usa os dados atuais do sistema e não tem dados de venda, giro, validade ou concorrência — por isso nenhum ganho potencial é lucro garantido: subir o preço pode reduzir o volume vendido.</p><p>Gerado em ${esc(analise.geradoEm)}.</p></div>`;

  const abasNav = [['resumo', 'Resumo']].concat(secoes.map((s) => [s.id, s.rotulo]));
  const secoesHtml = secoes.map((s) => `<section class="tab" id="t-${s.id}"><p class="sub">${esc(s.nota)}</p><p class="sub">${mi(s.linhas.length)} item(ns) — mostrando até ${mi(Math.min(LIMITE, s.linhas.length))}</p><div class="box"><div class="barra"><input type="search" placeholder="Filtrar por SKU ou descrição" data-busca="${s.id}"></div><div class="rolagem">${colunas(s.linhas, s.defs)}</div></div></section>`).join('');

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Análise Geral de Preço de Venda – Claeck Supermercado</title>
<style>
:root{--navy:#14284b;--blue:#2f5fa7;--line:#d7deea;--bg:#eef2f7;--mut:#5b6579}
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",Arial,sans-serif;background:var(--bg);color:#1d2433}
header{background:linear-gradient(90deg,var(--navy),var(--blue));color:#fff;padding:16px 24px}
header h1{margin:0;font-size:19px}
header p{margin:4px 0 0;font-size:12px;opacity:.85}
nav{display:flex;gap:6px;flex-wrap:wrap;background:#fff;border-bottom:1px solid var(--line);padding:8px 20px;position:sticky;top:0;z-index:5}
nav button{border:1px solid var(--line);background:#fff;border-radius:7px;padding:8px 14px;font:inherit;font-size:13px;cursor:pointer}
nav button.on{background:var(--navy);color:#fff;border-color:var(--navy);font-weight:600}
main{padding:16px 20px 40px;max-width:1700px;margin:auto}
.tab{display:none}.tab.on{display:block}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px}
.card{background:#fff;border:1px solid var(--line);border-top:3px solid var(--blue);border-radius:8px;padding:12px 14px}
.card small{color:var(--mut);font-size:12px}
.card b{display:block;font-size:21px;margin-top:4px}
.card.r{border-top-color:#c0392b}.card.g{border-top-color:#1e8449}.card.a{border-top-color:#d68910}
.box{background:#fff;border:1px solid var(--line);border-radius:9px;overflow:hidden;margin-bottom:14px}
.barra{display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--line);background:#f8fafc;flex-wrap:wrap}
.barra input{border:1px solid var(--line);border-radius:6px;padding:7px 10px;font:inherit;font-size:13px;min-width:240px}
.rolagem{max-height:70vh;overflow:auto}
table{width:100%;border-collapse:collapse;font-size:12px}
th{background:#0f2744;color:#fff;text-align:left;padding:8px;font-size:10.5px;text-transform:uppercase;position:sticky;top:0;white-space:nowrap}
td{padding:6px 8px;border-bottom:1px solid #eef1f6;white-space:nowrap}
td.n{text-align:right;font-variant-numeric:tabular-nums}
tbody tr:hover td{background:#fdf6d8}
.sub{color:var(--mut);font-size:13px}
@media print{nav{display:none}.tab{display:block!important}.rolagem{max-height:none}}
</style></head><body>
<header><h1>Análise Geral de Preço de Venda – Claeck Supermercado</h1><p>Análise geral por loja · preço on-line, preço off-line, custo de reposição e custo da última compra · margem e markup</p></header>
<nav id="nav">${abasNav.map(([id, rotulo], i) => `<button data-id="${id}" class="${i ? '' : 'on'}">${esc(rotulo)}</button>`).join('')}</nav>
<main id="main"><section class="tab on" id="t-resumo">${resumoHtml}</section>${secoesHtml}</main>
<script>
document.getElementById('nav').addEventListener('click', (ev)=>{
  const b = ev.target.closest('button'); if(!b) return;
  document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('on', x===b));
  document.querySelectorAll('.tab').forEach(s=>s.classList.toggle('on', s.id==='t-'+b.dataset.id));
});
document.querySelectorAll('[data-busca]').forEach((input)=>{
  input.addEventListener('input', ()=>{
    const termo = input.value.toLowerCase();
    const secao = input.closest('section');
    secao.querySelectorAll('tbody tr').forEach((tr)=>{
      tr.style.display = tr.textContent.toLowerCase().includes(termo) ? '' : 'none';
    });
  });
});
</script></body></html>`;
}

function base64Bytes(bytes) {
  let binario = '';
  const bloco = 8192;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

async function publicarArquivoTemporario(base64, nome) {
  const token = await obterTokenPublicacao();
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
        content: base64,
      }),
    });

  if (!resposta.ok) {
    const erro = await resposta.json().catch(() => ({}));
    throw new Error(erro.message || `GitHub ${resposta.status}`);
  }

  return `${URL_TEMP}/${nome}`;
}

async function gerarAnaliseGeralPrecosHTML() {
  const botao = document.getElementById('analise-geral-html');
  if (!botao) return;
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const { porLoja, resumo } = await coletarDadosPrecosGerais();
    const analise = analisarPrecosGerais(porLoja);
    const html = montarHtmlAnaliseGeralPrecos(porLoja, resumo, analise);
    const link = await publicarTemporario(html, 'analise-geral-preco-venda');
    await esperarPublicacao(link);
    ui.toast('Relatório publicado: ' + link);
    window.open(link, '_blank');
  } catch (erro) {
    console.error(erro);
    ui.toast('Não foi possível gerar o relatório (' + erro.message + ').', 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

async function gerarAnaliseGeralPrecosExcel() {
  const botao = document.getElementById('analise-geral-excel');
  if (!botao) return;
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const { porLoja, resumo } = await coletarDadosPrecosGerais();
    const analise = analisarPrecosGerais(porLoja);

    const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
    const livro = XLSX.utils.book_new();
    const r2 = (v) => (v == null || Number.isNaN(Number(v)) ? 0 : Number(Number(v).toFixed(2)));
    const r3 = (v) => (v == null || Number.isNaN(Number(v)) ? 0 : Number(Number(v).toFixed(3)));

    const todos = [];
    Object.keys(porLoja).forEach((loja) => {
      (porLoja[loja] || []).forEach((l) => {
        todos.push([loja, l[0], l[10] || '', l[1], l[2], r3(l[3]), r2(l[4]), r2(l[5]), r2(l[6]), r2(l[7]), r2(l[8]), r2(l[9])]);
      });
    });

    const cabDados = ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço On-Line', 'Preço Off-Line', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', '% Markup'];
    const planDados = XLSX.utils.aoa_to_sheet([cabDados].concat(todos));
    planDados['!freeze'] = { xSplit: 0, ySplit: 1 };
    planDados['!autofilter'] = { ref: `A1:L${todos.length + 1}` };
    XLSX.utils.book_append_sheet(livro, planDados, 'Dados');

    const resumoLinhas = [
      ['Análise Geral de Preço de Venda — Claeck Supermercado'],
      ['Gerado em', analise.geradoEm],
      [],
      ['Produtos analisados', analise.totais.itens],
      ['Com preço', analise.totais.comPreco],
      ['Com custo', analise.totais.comCusto],
      ['Com estoque positivo', analise.totais.comEstoquePos],
      ['Estoque a preço de venda (R$)', r2(analise.totais.valorEstoqueVenda)],
      ['Estoque a custo (R$)', r2(analise.totais.valorEstoqueCusto)],
      ['Margem ponderada do estoque (%)', r2(analise.totais.margemPonderada)],
      ['Prejuízo em estoque (R$)', r2(analise.totais.prejuizoEstoque)],
      [],
      ['Distribuição de margem'],
      ['Faixa', 'Itens'],
      ['Prejuízo', analise.distribuicao.prejuizo],
      ['0 a < 10%', analise.distribuicao['0-10']],
      ['10 a < 20%', analise.distribuicao['10-20']],
      ['20 a < 30%', analise.distribuicao['20-30']],
      ['30 a < 50%', analise.distribuicao['30-50']],
      ['>= 50%', analise.distribuicao['>=50']],
      ['Sem preço', analise.distribuicao.semPreco],
      ['Sem custo', analise.distribuicao.semCusto],
      [],
      ['Por loja'],
      ['Loja', 'Itens', 'Sem preço', 'Margem negativa', 'Estoque a venda (R$)', 'Estoque a custo (R$)', 'Margem média (%)'],
    ].concat(resumo.map((r) => [r.loja, r.itens, r.semPreco, r.margemNegativa, r2(r.vendaPotencial), r2(r.custoTotal), r2(r.margemMedia)]));
    const planResumo = XLSX.utils.aoa_to_sheet(resumoLinhas);
    XLSX.utils.book_append_sheet(livro, planResumo, 'Resumo');

    const abasListas = [
      ['Prejuizo', analise.listas.prejuizo, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', '% Markup', 'Prejuízo / un. (R$)', 'Prejuízo em estoque (R$)', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.custoCompra), r2(l.margem), r2(l.markup), r2(l.prejuizoUnidade), r2(l.prejuizoEstoque)]]],
      ['Preco_Zerado', analise.listas.precoZerado, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Custo Reposição', 'Custo Últ. Compra', 'Valor em estoque (custo R$)', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.custoReposicao), r2(l.custoCompra), r2(l.valorEstoqueCusto)]]],
      ['Sem_Custo', analise.listas.semCusto, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', '% Margem', '% Markup', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.margem), r2(l.markup)]]],
      ['Margem_Baixa', analise.listas.margemBaixa, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', '% Markup', 'Preço-alvo 25% (R$)', 'Preço-alvo 30% (R$)', 'Ganho / un. a 25% (R$)', 'Ganho em estoque a 25% (R$)', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.custoCompra), r2(l.margem), r2(l.markup), r2(l.precoAlvo25), r2(l.precoAlvo30), r2(l.ganhoUnidade25), r2(l.ganhoEstoque25)]]],
      ['Custo_Subindo', analise.listas.custoSubindo, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', 'Variação do custo (%)', '% Margem (reposição)', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.custoCompra), r2(l.margem), r2(l.variacaoCustoPct), r2(l.margemReposicao)]]],
      ['Divergencia_Lojas', analise.listas.divergencia, ['SKU', 'EAN', 'Descrição', 'Un.', 'Menor preço (R$)', 'Maior preço (R$)', 'Amplitude (R$)', 'Amplitude (%)', 'Melhor margem (%)', 'Loja da melhor margem', 'Preços por loja', (l) => [l.sku, l.ean, l.descricao, l.unidade, r2(l.menorPreco), r2(l.maiorPreco), r2(l.amplitude), r2(l.amplitudePct), r2(l.melhorMargem), l.lojaMelhorMargem, l.lojasPrecos]]],
      ['Margem_Alta', analise.listas.margemAlta, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', '% Markup', 'Valor em estoque (venda R$)', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.custoCompra), r2(l.margem), r2(l.markup), r2(l.valorEstoqueVenda)]]],
      ['Estoque_Negativo', analise.listas.estoqueNegativo, ['Loja', 'SKU', 'EAN', 'Descrição', 'Un.', 'Estoque', 'Preço', 'Custo Reposição', 'Custo Últ. Compra', '% Margem', '% Markup', (l) => [l.loja, l.sku, l.ean, l.descricao, l.unidade, r3(l.estoque), r2(l.preco), r2(l.custoReposicao), r2(l.custoCompra), r2(l.margem), r2(l.markup)]]],
    ];
    abasListas.forEach(([nome, lista, defs]) => {
      const cab = defs.slice(0, -1);
      const fn = defs[defs.length - 1];
      const plan = XLSX.utils.aoa_to_sheet([cab].concat(lista.map(fn)));
      plan['!freeze'] = { xSplit: 0, ySplit: 1 };
      if (lista.length) {
        const col = String.fromCharCode(64 + cab.length);
        plan['!autofilter'] = { ref: `A1:${col}${lista.length + 1}` };
      }
      XLSX.utils.book_append_sheet(livro, plan, nome);
    });

    // Resumo precisa ficar como primeira aba: reordena as abas.
    livro.SheetNames = ['Resumo'].concat(livro.SheetNames.filter((n) => n !== 'Resumo'));

    const bytes = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
    const nome = `analise-geral-preco-venda-${carimboData()}.xlsx`;

    try {
      const link = await publicarArquivoTemporario(base64Bytes(new Uint8Array(bytes)), nome);
      await esperarPublicacao(link);
      const alvo = document.getElementById('analise-geral-link');
      if (alvo) alvo.innerHTML = `Excel publicado: <a href="${link}" target="_blank" rel="noopener">${link}</a>`;
      ui.toast('Excel publicado: ' + link);
      const a = document.createElement('a');
      a.href = link;
      a.download = nome;
      a.target = '_blank';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (erro) {
      console.error(erro);
      ui.toast('Não foi possível publicar o Excel (' + erro.message + '). Baixando o arquivo localmente.', 'erro');
      const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nome;
      a.click();
      URL.revokeObjectURL(url);
    }
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}


function montarHtmlPrecos(porLoja, resumo) {
  const dados = JSON.stringify({ porLoja, resumo }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Análise de Preço de Venda – Claeck Supermercado</title>
<style>
:root{--navy:#14284b;--blue:#2f5fa7;--line:#d7deea;--bg:#eef2f7;--mut:#5b6579}
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",Arial,sans-serif;background:var(--bg);color:#1d2433}
header{background:linear-gradient(90deg,var(--navy),var(--blue));color:#fff;padding:16px 24px}
header h1{margin:0;font-size:19px}
header p{margin:4px 0 0;font-size:12px;opacity:.85}
nav{display:flex;gap:6px;flex-wrap:wrap;background:#fff;border-bottom:1px solid var(--line);
  padding:8px 20px;position:sticky;top:0;z-index:5}
nav button{border:1px solid var(--line);background:#fff;border-radius:7px;padding:8px 14px;
  font:inherit;font-size:13px;cursor:pointer}
nav button.on{background:var(--navy);color:#fff;border-color:var(--navy);font-weight:600}
main{padding:16px 20px 40px;max-width:1700px;margin:auto}
.tab{display:none}.tab.on{display:block}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px}
.card{background:#fff;border:1px solid var(--line);border-top:3px solid var(--blue);
  border-radius:8px;padding:12px 14px}
.card small{color:var(--mut);font-size:12px}
.card b{display:block;font-size:21px;margin-top:4px}
.card.r{border-top-color:#c0392b}.card.g{border-top-color:#1e8449}
.card.a{border-top-color:#d68910}
.box{background:#fff;border:1px solid var(--line);border-radius:9px;overflow:hidden}
.barra{display:flex;gap:8px;align-items:center;padding:10px 12px;
  border-bottom:1px solid var(--line);background:#f8fafc;flex-wrap:wrap}
.barra input{border:1px solid var(--line);border-radius:6px;padding:7px 10px;
  font:inherit;font-size:13px;min-width:240px}
.barra button{border:1px solid var(--line);background:#fff;border-radius:6px;
  padding:7px 12px;font:inherit;font-size:13px;cursor:pointer}
.rolagem{max-height:70vh;overflow:auto}
table{width:100%;border-collapse:collapse;font-size:12px}
th{background:#0f2744;color:#fff;text-align:left;padding:8px;font-size:10.5px;
  text-transform:uppercase;position:sticky;top:0;white-space:nowrap}
td{padding:6px 8px;border-bottom:1px solid #eef1f6;white-space:nowrap}
td.n{text-align:right;font-variant-numeric:tabular-nums}
tbody tr:hover td{background:#fdf6d8}
.pos{color:#1e8449;font-weight:600}.neg{color:#c0392b;font-weight:600}
@media print{nav{display:none}.tab{display:block!important}.rolagem{max-height:none}}
</style></head><body>
<header>
  <h1>Análise de Preço de Venda – Claeck Supermercado</h1>
  <p>Produtos por estabelecimento · preço on-line, preço off-line, custo de reposição
     e custo da última compra</p>
</header>
<nav id="nav"></nav>
<main id="main"></main>
<script>
const D = ${dados};

const nf = (v,d=2) => Number(v||0).toLocaleString('pt-BR',
  {minimumFractionDigits:d,maximumFractionDigits:d});
const mi = (v) => Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:0});

const abas = [['resumo','Resumo']].concat(Object.keys(D.porLoja).map(
  (nome,i)=>['l'+i, nome.replace(' - ', ' · ')]));

const nav = document.getElementById('nav');
const main = document.getElementById('main');
abas.forEach(([id,rotulo],i)=>{
  nav.insertAdjacentHTML('beforeend',
    '<button data-id="'+id+'" class="'+(i?'':'on')+'">'+rotulo+'</button>');
  main.insertAdjacentHTML('beforeend',
    '<section class="tab '+(i?'':'on')+'" id="t-'+id+'"></section>');
});
nav.addEventListener('click', (ev)=>{
  const b = ev.target.closest('button'); if(!b) return;
  nav.querySelectorAll('button').forEach(x=>x.classList.toggle('on', x===b));
  document.querySelectorAll('.tab').forEach(
    s=>s.classList.toggle('on', s.id==='t-'+b.dataset.id));
});

const totItens = D.resumo.reduce((s,r)=>s+r.itens,0);
const totVenda = D.resumo.reduce((s,r)=>s+r.vendaPotencial,0);
const totCusto = D.resumo.reduce((s,r)=>s+r.custoTotal,0);
const totSem = D.resumo.reduce((s,r)=>s+r.semPreco,0);
const totNeg = D.resumo.reduce((s,r)=>s+r.margemNegativa,0);

document.getElementById('t-resumo').innerHTML =
  '<div class="cards">'
  + '<div class="card"><small>Produtos analisados</small><b>'+mi(totItens)+'</b></div>'
  + '<div class="card"><small>Estoque a preço de venda</small><b>R$ '+nf(totVenda)+'</b></div>'
  + '<div class="card"><small>Estoque a custo</small><b>R$ '+nf(totCusto)+'</b></div>'
  + '<div class="card g"><small>Margem média</small><b>'
    + nf(totVenda?((totVenda-totCusto)/totVenda)*100:0)+'%</b></div>'
  + '<div class="card a"><small>Sem preço on-line</small><b>'+mi(totSem)+'</b></div>'
  + '<div class="card r"><small>Com margem negativa</small><b>'+mi(totNeg)+'</b></div>'
  + '</div>'
  + '<div class="box"><table><thead><tr><th>Loja</th><th class="n">Itens</th>'
  + '<th class="n">Sem preço</th><th class="n">Margem negativa</th>'
  + '<th class="n">Estoque a venda</th><th class="n">Estoque a custo</th>'
  + '<th class="n">Margem média</th></tr></thead><tbody>'
  + D.resumo.map(r=>'<tr><td>'+r.loja+'</td><td class="n">'+mi(r.itens)+'</td>'
    + '<td class="n">'+mi(r.semPreco)+'</td>'
    + '<td class="n '+(r.margemNegativa?'neg':'')+'">'+mi(r.margemNegativa)+'</td>'
    + '<td class="n">'+nf(r.vendaPotencial)+'</td>'
    + '<td class="n">'+nf(r.custoTotal)+'</td>'
    + '<td class="n">'+nf(r.margemMedia)+'%</td></tr>').join('')
  + '</tbody></table></div>';

Object.keys(D.porLoja).forEach((nome,i)=>{
  const linhas = D.porLoja[nome];
  const alvo = document.getElementById('t-l'+i);
  alvo.innerHTML =
    '<div class="box"><div class="barra">'
    + '<input type="search" placeholder="Filtrar por SKU ou descrição" data-busca>'
    + '<button type="button" data-csv>Exportar CSV</button>'
    + '<button type="button" onclick="window.print()">Imprimir</button>'
    + '<span class="sub" data-contagem></span></div>'
    + '<div class="rolagem"><table><thead><tr>'
    + '<th>SKU</th><th>Descrição</th><th>Un.</th><th class="n">Estoque</th>'
    + '<th class="n">Preço On-Line</th><th class="n">Preço Off-Line</th>'
    + '<th class="n">Custo Reposição</th><th class="n">Custo Últ. Compra</th>'
    + '<th class="n">% Margem</th><th class="n">% Markup</th>'
    + '</tr></thead><tbody></tbody></table></div></div>';

  const corpo = alvo.querySelector('tbody');
  const contagem = alvo.querySelector('[data-contagem]');
  const busca = alvo.querySelector('[data-busca]');

  const desenhar = (termo='') => {
    const t = termo.toLowerCase();
    const filtradas = t
      ? linhas.filter(l => (l[0]+' '+l[1]).toLowerCase().includes(t))
      : linhas;
    contagem.textContent = filtradas.length + ' de ' + linhas.length + ' item(ns)';
    corpo.innerHTML = filtradas.slice(0, 3000).map(l=>'<tr>'
      + '<td class="mono">'+l[0]+'</td><td>'+l[1]+'</td><td>'+l[2]+'</td>'
      + '<td class="n">'+nf(l[3],3)+'</td><td class="n">'+nf(l[4])+'</td>'
      + '<td class="n">'+nf(l[5])+'</td><td class="n">'+nf(l[6])+'</td>'
      + '<td class="n">'+nf(l[7])+'</td>'
      + '<td class="n '+(l[8]<0?'neg':'')+'">'+nf(l[8])+'%</td>'
      + '<td class="n '+(l[9]<0?'neg':'')+'">'+nf(l[9])+'%</td></tr>').join('');
  };

  desenhar();
  busca.addEventListener('input', ()=>desenhar(busca.value));

  alvo.querySelector('[data-csv]').addEventListener('click', ()=>{
    const cab = ['SKU','Descricao','Unidade','Estoque','PrecoOnLine','PrecoOffLine',
      'CustoReposicao','CustoUltimaCompra','Margem','Markup'];
    const csv = [cab.join(';')].concat(linhas.map(l =>
      [l[0], '"'+String(l[1]).replace(/"/g,'""')+'"', l[2], l[3], l[4], l[5],
       l[6], l[7], l[8], l[9]].join(';')));
    const blob = new Blob(['\ufeff'+csv.join('\n')], {type:'text/csv;charset=utf-8'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'precos-' + nome.replace(/[^a-z0-9]+/gi,'-').toLowerCase() + '.csv';
    a.click();
  });
});
</script></body></html>`;
}

function filtroAtivo(consulta) {
  if (situacao === 'ativos') return consulta.eq('produtos.ativo', true);
  if (situacao === 'inativos') return consulta.eq('produtos.ativo', false);
  return consulta;
}

function consulta() {
  let q = sb.from('produto_estoque_vendas_mensais')
    .select('*, produtos!inner(ativo)', { count: 'exact' })
    .eq('loja_id', lojaId)
    .eq('ano', Number(ano));

  q = filtroAtivo(q);

  if (categoriaFiltro) q = q.eq('categoria', categoriaFiltro);
  if (subcategoriaFiltro) q = q.eq('subcategoria', subcategoriaFiltro);
  if (familiaFiltro) q = q.ilike('familia', `%${familiaFiltro}%`);

  const t = busca.replace(/[%,()]/g, ' ').trim();
  if (t) q = q.or(`sku.ilike.%${t}%,ean.ilike.%${t}%,descricao.ilike.%${t}%`);

  return q.order('sku', { ascending: true });
}

async function carregar() {
  const alvo = document.getElementById('alvo');
  if (!alvo) return;

  const meu = ++pedido;
  itens = [];
  total = 0;
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';

  try {
    const { data, error, count } = await consulta().range(0, PAGINA - 1);
    if (error) throw new Error(error.message);
    if (meu !== pedido) return;

    itens = data || [];
    total = count || itens.length;
    desenhar();
  } catch (erro) {
    if (meu !== pedido) return;
    alvo.innerHTML = `<div class="cartao"><h2>Não foi possível carregar</h2>
      <p class="sub">${ui.esc(erro.message)}</p></div>`;
  }
}

async function carregarMais() {
  const botao = document.getElementById('mais');
  if (botao) { botao.disabled = true; botao.textContent = 'Carregando…'; }

  const meu = pedido;

  try {
    const { data, error, count } = await consulta()
      .range(itens.length, itens.length + PAGINA - 1);
    if (error) throw new Error(error.message);
    if (meu !== pedido) return;

    itens = itens.concat(data || []);
    if (count) total = count;
    desenhar();
  } catch (erro) {
    ui.toast(erro.message, 'erro');
    if (botao) { botao.disabled = false; botao.textContent = 'Carregar mais'; }
  }
}

function desenhar() {
  const alvo = document.getElementById('alvo');
  const resumo = document.getElementById('resumo');

  if (resumo) resumo.textContent = `${itens.length} de ${total} produto(s)`;

  if (!itens.length) {
    alvo.innerHTML = ui.vazio('Nenhum produto encontrado para esta loja/ano.');
    return;
  }

  const meses = (p) => MESES.map((_, i) => {
    const chave = `mes_${String(i + 1).padStart(2, '0')}`;
    return Number(p[chave]) || 0;
  });

  const soma = (indice) => itens.reduce((s, p) => s + meses(p)[indice], 0);
  const somaEstoque = itens.reduce((s, p) => s + (Number(p.estoque) || 0), 0);
  const somaTotal = itens.reduce((s, p) => s + (Number(p.total_ano) || 0), 0);
  const restantes = total - itens.length;

  alvo.innerHTML = `
    <div class="tabela-rolagem">
      <table class="tabela-relatorio tabela-mensal">
        <thead>
          <tr>
            <th>SKU</th>
            <th>EAN</th>
            <th>Descrição</th>
            <th>UN.</th>
            <th class="num">Estoque<br>Atual</th>
            <th class="num">Venda<br>Média<br>Diária</th>
            ${MESES.map((m) => `<th class="num">QTD<br>Venda<br>${m}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${itens.map((p) => `<tr>
            <td class="mono">${ui.esc(p.sku)}</td>
            <td class="mono">${ui.esc(p.ean || '—')}</td>
            <td>${ui.esc(p.descricao)}</td>
            <td>${ui.esc(p.unidade || '—')}</td>
            <td class="num">${numero(p.estoque)}</td>
            <td class="num">${numero((Number(p.total_ano) || 0) / 365)}</td>
            ${meses(p).map((q) => `<td class="num ${q ? '' : 'zero-mensal'}">${numero(q)}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4">TOTAL DESTA PÁGINA</td>
            <td class="num">${numero(somaEstoque)}</td>
            <td class="num">${numero(somaTotal / 365)}</td>
            ${MESES.map((_, i) => `<td class="num">${numero(soma(i))}</td>`).join('')}
          </tr>
        </tfoot>
      </table>
    </div>
    ${restantes > 0 ? `
      <div style="text-align:center;padding:14px 0">
        <button type="button" class="botao-pequeno" id="mais">
          Carregar mais (${itens.length} de ${total})</button>
      </div>` : ''}`;

  const mais = document.getElementById('mais');
  if (mais) mais.addEventListener('click', carregarMais);
}

function imprimir() {
  const loja = lojas.find((l) => l.id === lojaId);
  const tabela = document.querySelector('#alvo table');
  if (!tabela) return;

  const janela = window.open('', '_blank');
  janela.document.write(`
    <html lang="pt-BR"><head><meta charset="utf-8">
    <title>Estoque Atual e Vendas por Mês</title>
    <style>
      @page{size:A4 landscape;margin:8mm}
      body{font-family:system-ui,Arial,sans-serif;color:#111827}
      h1{font-size:15px;margin:0 0 2px}
      .sub{font-size:10px;color:#4b5563;margin-bottom:8px}
      table{width:100%;border-collapse:collapse;font-size:8px}
      th,td{border:1px solid #9aa6b5;padding:3px 4px}
      thead th{background:#0f2744;color:#fff;font-size:7.5px;text-transform:uppercase}
      .num{text-align:right;white-space:nowrap}
      tfoot td{background:#e5e7eb;font-weight:700}
    </style></head><body>
    <h1>Estoque Atual e Quantidade Vendida por Mês</h1>
    <div class="sub">${ui.esc(loja ? loja.nome : '')} · Ano: ${ano}
      · ${itens.length} de ${total} produtos
      · ${new Date().toLocaleDateString('pt-BR')}</div>
    ${tabela.outerHTML}
    <script>window.onload=function(){window.print()}<\/script>
    </body></html>`);
  janela.document.close();
}

// ------------------------------------------- análise de ruptura e transferência
async function paginar(montar) {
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
    if (inicio > 60000) break;
  }

  return saida;
}

const refDe = (mes) => {
  const d3 = ((mes.mes_09 || 0) + (mes.mes_10 || 0) + (mes.mes_11 || 0)) / 91;
  const d6 = ((mes.mes_06 || 0) + (mes.mes_07 || 0) + (mes.mes_08 || 0)
    + (mes.mes_09 || 0) + (mes.mes_10 || 0) + (mes.mes_11 || 0)) / 183;
  return Math.max(d3, d6);
};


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

async function gerarRupturas(curvaA = false) {
  const botao = document.getElementById(curvaA ? 'rupturas-curva-a' : 'rupturas');
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando relatório…';

  try {
    const anoRef = Number(ano);
    const STATUS = { Ruptura: 0, 'Crítico': 1, 'Atenção': 2 };

    // 1) itens em risco (view já aplica os critérios do modelo)
    let consultaRisco = sb.from('vw_ruptura_loja')
      .select('loja_id, sku, descricao, unidade, marca, estoque, m9, m10, m11, d3, d6, ref, dias, situacao, need')
      .eq('ano', anoRef)
      .not('situacao', 'is', null);

    if (situacao === 'ativos') consultaRisco = consultaRisco.eq('ativo', true);
    if (situacao === 'inativos') consultaRisco = consultaRisco.eq('ativo', false);
    if (curvaA) consultaRisco = consultaRisco.eq('curva_a', true);

    const risco = await paginar(() => consultaRisco.order('sku', { ascending: true }));

    // Curva A: a necessidade é calculada para 10 dias de venda
    if (curvaA) {
      for (const item of risco) {
        const ref = Number(item.ref) || 0;
        const estoque = Number(item.estoque) || 0;
        item.need = Number(Math.max(ref * 10 - Math.max(estoque, 0), 0).toFixed(2));
      }
    }

    if (!risco.length) {
      ui.toast('Nenhum item em risco para os filtros atuais.', 'erro');
      return;
    }

    // 2) itens com giro por loja (card)
    const { data: giro } = await sb.from('vw_giro_loja')
      .select('loja_id, itens').eq('ano', anoRef);

    // 3) estoque das mesmas SKUs em todas as lojas (para origem e rede)
    const skus = Array.from(new Set(risco.map((r) => r.sku)));
    const porSku = new Map();

    for (let i = 0; i < skus.length; i += 100) {
      const lote = skus.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await sb.from('produto_estoque_vendas_mensais')
        .select('sku, loja_id, estoque, mes_06, mes_07, mes_08, mes_09, mes_10, mes_11')
        .eq('ano', anoRef)
        .in('sku', lote);

      if (error) throw new Error(error.message);

      for (const l of data || []) {
        if (!porSku.has(l.sku)) porSku.set(l.sku, {});
        porSku.get(l.sku)[l.loja_id] = {
          est: Number(l.estoque) || 0,
          ref: refDe(l),
          m10: Number(l.mes_10) || 0,
          m11: Number(l.mes_11) || 0,
        };
      }
    }

    const numeroLoja = (id) => Number((lojas.find((l) => l.id === id)?.nome || '')
      .match(/LOJA\s*(\d+)/)?.[1] || 0);

    // 4) rupturas ordenadas (ruptura → crítico → atenção, maior giro primeiro)
    const ordenadas = [...risco].sort((a, b) => (
      (STATUS[a.situacao] ?? 3) - (STATUS[b.situacao] ?? 3)
      || Number(b.ref) - Number(a.ref)
    ));

    const recebido = new Map();    // chave loja|sku -> qtd
    const origemDe = new Map();    // chave loja|sku -> loja origem (nº)
    const mv = [];
    const estoqueAtual = new Map(); // sku -> {lojaId: est}

    for (const r of risco) {
      const chaveSku = r.sku;
      if (!estoqueAtual.has(chaveSku)) {
        const mapa = {};
        for (const [lojaId, dados] of Object.entries(porSku.get(chaveSku) || {})) {
          mapa[lojaId] = dados.est;
        }
        estoqueAtual.set(chaveSku, mapa);
      }
    }

    for (const r of ordenadas) {
      const chave = `${r.loja_id}|${r.sku}`;
      const precisa = Number(r.need) || 0;
      if (precisa <= 0) continue;

      const estoques = estoqueAtual.get(r.sku) || {};
      let melhor = null;
      let melhorSobra = 0;

      for (const loja of lojas) {
        if (loja.id === r.loja_id) continue;
        const info = (porSku.get(r.sku) || {})[loja.id];
        if (!info) continue;

        const atual = estoques[loja.id] !== undefined ? estoques[loja.id] : info.est;
        if (atual <= 0) continue;

        const semGiro = info.m10 === 0 && info.m11 === 0;
        const sobra = semGiro ? atual : Math.max(atual - info.ref * 60, 0);

        if (sobra > melhorSobra) {
          melhorSobra = sobra;
          melhor = { loja, info, atual };
        }
      }

      if (!melhor || melhorSobra <= 0) continue;

      const fracionado = /KG|LT|L\b|FRAC/i.test(r.unidade || '');
      const minimo = fracionado ? 0.5 : 2;
      const qtd = Math.min(melhorSobra, precisa);
      if (qtd < minimo) continue;

      recebido.set(chave, (recebido.get(chave) || 0) + qtd);
      origemDe.set(chave, numeroLoja(melhor.loja.id));

      estoques[melhor.loja.id] = melhor.atual - qtd;

      const estDestino = Number(r.estoque) || 0;
      const refDestino = Number(r.ref) || 0;
      const refOrigem = melhor.info.ref;

      mv.push([
        r.sku, r.descricao, numeroLoja(melhor.loja.id), numeroLoja(r.loja_id),
        Number(qtd.toFixed(3)), r.situacao,
        estDestino, Number(refDestino.toFixed(4)),
        estDestino <= 0 ? 0 : Number((estDestino / refDestino).toFixed(2)),
        Number(melhor.atual.toFixed(3)), Number(refOrigem.toFixed(4)),
        refOrigem > 0 ? Number(((melhor.atual - qtd) / refOrigem).toFixed(2)) : null,
        r.marca || '',
      ]);
    }

    const rp = risco.map((r) => {
      const chave = `${r.loja_id}|${r.sku}`;
      const got = recebido.get(chave) || 0;
      const need = Number(r.need) || 0;

      return [
        numeroLoja(r.loja_id), r.sku, r.descricao, Number(Number(r.estoque).toFixed(3)),
        Number(r.m9) || 0, Number(r.m10) || 0, Number(r.m11) || 0,
        Number(Number(r.d3).toFixed(4)), Number(Number(r.d6).toFixed(4)),
        Number(Number(r.ref).toFixed(4)),
        Number(r.estoque) <= 0 ? 0 : Number(r.dias),
        r.situacao, need, Number(got.toFixed(3)),
        origemDe.get(chave) ? `Loja ${origemDe.get(chave)}` : '—',
        Number(Math.max(need - got, 0).toFixed(3)),
        got > 0 ? 'Transferido' : 'Sem origem',
        r.marca || '',
      ];
    });

    // RD: rede por produto
    const rdMap = new Map();
    for (const r of risco) {
      if (!rdMap.has(r.sku)) rdMap.set(r.sku, { d: r.descricao, m: r.marca || '', l: [null, null, null, null] });
      const item = rdMap.get(r.sku);
      const n = numeroLoja(r.loja_id);
      if (n >= 1 && n <= 4) {
        const est = Number(r.estoque) || 0;
        const ref = Number(r.ref) || 0;
        item.l[n - 1] = [est, Number(ref.toFixed(4)), est <= 0 ? 0 : Number((est / ref).toFixed(2))];
      }
    }

    const rd = Array.from(rdMap.entries()).map(([sku, v]) => [sku, v.d, v.l, v.m]);

    const act = {};
    for (const g of giro || []) act[numeroLoja(g.loja_id)] = Number(g.itens) || 0;

    const dados = { mv, rp, rd, act };

    // 5) injeta no modelo
    const resposta = await fetch(`assets/relatorio-rupturas.html?v=${Date.now()}`);
    if (!resposta.ok) throw new Error('Modelo do relatório não encontrado.');
    const template = await resposta.text();

    const inicio = template.indexOf('const D=');
    const abre = template.indexOf('{', inicio);
    let nivel = 0;
    let emTexto = false;
    let escape = false;
    let fim = -1;

    for (let i = abre; i < template.length; i += 1) {
      const ch = template[i];
      if (emTexto) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') emTexto = false;
        continue;
      }
      if (ch === '"') emTexto = true;
      else if (ch === '{') nivel += 1;
      else if (ch === '}') {
        nivel -= 1;
        if (nivel === 0) { fim = i; break; }
      }
    }

    if (abre < 0 || fim < 0) throw new Error('Modelo do relatório inválido.');

    let html = template.slice(0, abre) + JSON.stringify(dados) + template.slice(fim + 1);

    if (curvaA) {
      html = html
        .replace(
          'Relatório 219 (estoque atual e vendas por mês) · vendas de 01/01 a 30/11/2026'
          + ' · estoque em 01/12/2026 · Lojas 1 a 4',
          'Relatório 219 (estoque atual e vendas por mês) · produtos mais vendidos (20%)'
          + ' · necessidade para 10 dias de venda · Lojas 1 a 4');

      // troca todas as ocorrências (title + h1)
      html = html.split('Transferências entre Lojas e Rupturas – Claeck Supermercado')
        .join('Transferências entre Lojas e Rupturas dos Produtos Mais Vendidos (20%)'
          + ' - Para 10 dias de Venda – Claeck Supermercado');

      // premissa de 10 dias
      html = html.split('o que falta para 30 dias de venda (média diária × 30 menos o estoque positivo).')
        .join('o que falta para 10 dias de venda (média diária × 10 menos o estoque positivo).');
    }

    botao.textContent = 'Publicando…';

    try {
      const link = await publicarTemporario(html,
        curvaA ? 'rupturas-curva-a' : 'rupturas');
      botao.textContent = 'Aguardando o GitHub…';
      await esperarPublicacao(link);
      ui.toast('Relatório publicado: ' + link);
      window.open(link, '_blank');
    } catch (erroPublicacao) {
      console.warn(erroPublicacao);
      ui.toast('Não foi possível publicar (' + erroPublicacao.message
        + '). Abrindo localmente.', 'erro');

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    }
  } catch (erro) {
    ui.toast(erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}


// ------------------------------------------------ encarte Espaço Saudável
async function gerarEspacoSaudavel() {
  const botao = document.getElementById('espaco-saudavel');
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const anoRef = Number(ano);
    const CATEGORIA = 'ESPACO SAUDAVEL';

    // 1) produtos da categoria nas 4 lojas
    // A coluna categoria da view vem nula; resolve pela categoria do cadastro.
    const { data: cats } = await sb.from('arm_categorias')
      .select('id').ilike('descricao', CATEGORIA);
    const categoriaId = cats && cats[0] ? cats[0].id : null;
    const produtosCat = categoriaId
      ? await paginar(() => sb.from('produtos')
        .select('sku').eq('categoria_id', categoriaId)
        .order('sku', { ascending: true }))
      : [];
    const skusCat = produtosCat.map((p) => p.sku);
    const linhas = [];
    for (let i = 0; i < skusCat.length; i += 100) {
      const lote = skusCat.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      linhas.push(...await paginar(() => sb.from('produto_estoque_vendas_mensais')
        .select('sku, ean, descricao, unidade, loja_id, estoque, total_ano')
        .eq('ano', anoRef)
        .in('sku', lote)
        .order('sku', { ascending: true })));
    }

    const mapa = new Map();
    for (const l of linhas) {
      if (!mapa.has(l.sku)) {
        mapa.set(l.sku, {
          sku: l.sku, ean: l.ean || '', desc: l.descricao || '', un: l.unidade || '',
          est: [0, 0, 0, 0], vt: 0, lojas: new Set(),
        });
      }
      const item = mapa.get(l.sku);
      const indice = lojas.findIndex((x) => x.id === l.loja_id);
      if (indice >= 0) {
        item.est[indice] += Number(l.estoque) || 0;
        if ((Number(l.estoque) || 0) > 0) item.lojas.add(indice);
        item.vt += Number(l.total_ano) || 0;
      }
    }

    // 2) precisa ter estoque positivo nas 4 lojas
    const elegiveis = Array.from(mapa.values())
      .filter((p) => p.est.every((e) => e > 0));

    elegiveis.sort((a, b) => {
      const totalA = a.est.reduce((s, v) => s + v, 0);
      const totalB = b.est.reduce((s, v) => s + v, 0);
      if (a.vt !== b.vt) return a.vt - b.vt;   // menos vendido primeiro
      return totalB - totalA;                  // empate: mais estoque primeiro
    });

    const escolhidos = elegiveis.slice(0, 30);

    if (!escolhidos.length) {
      ui.toast('Nenhum produto da categoria com estoque nas 4 lojas.', 'erro');
      return;
    }

    // 3) venda média (últimos 3 meses completos) e custo médio (último ano)
    // Venda média: preço médio de venda = soma(valor_venda)/soma(quantidade)
    // de produto_vendas_mensais nos 3 últimos meses completos, todas as lojas.
    // Custo médio: custo médio das entradas = soma(valor_compra)/
    // soma(qtd_nf_entrada) de preco_analises nos últimos 12 meses.
    const skus = escolhidos.map((p) => p.sku);
    const hoje = new Date();
    const mesesVenda = [];
    for (let i = 1; i <= 3; i++) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      mesesVenda.push({ ano: d.getFullYear(), mes: d.getMonth() + 1 });
    }
    const inicioCusto = new Date(hoje.getFullYear() - 1, hoje.getMonth(), hoje.getDate())
      .toISOString().slice(0, 10);

    const { data: prods } = await sb.from('produtos')
      .select('id, sku').in('sku', skus);
    const skuPorId = new Map((prods || []).map((x) => [x.id, x.sku]));
    const ids = Array.from(skuPorId.keys());

    const vendas = new Map();
    for (const { ano: a, mes: m } of mesesVenda) {
      // eslint-disable-next-line no-await-in-loop
      const linhasV = await paginar(() => sb.from('produto_vendas_mensais')
        .select('produto_id, quantidade, valor_venda')
        .eq('ano', a).eq('mes', m).in('produto_id', ids)
        .order('produto_id', { ascending: true }));
      for (const v of linhasV) {
        const chave = skuPorId.get(v.produto_id);
        if (!chave || v.valor_venda === null) continue;
        if (!vendas.has(chave)) vendas.set(chave, { qtd: 0, venda: 0 });
        const item = vendas.get(chave);
        item.qtd += Number(v.quantidade) || 0;
        item.venda += Number(v.valor_venda) || 0;
      }
    }

    const custos = new Map();
    const linhasC = await paginar(() => sb.from('preco_analises')
      .select('sku, qtd_nf_entrada, valor_compra')
      .gte('data', inicioCusto).in('sku', skus)
      .order('sku', { ascending: true }));
    for (const c of linhasC) {
      const qtd = Number(c.qtd_nf_entrada) || 0;
      const valor = Number(c.valor_compra) || 0;
      if (qtd <= 0 || valor <= 0) continue;
      if (!custos.has(c.sku)) custos.set(c.sku, { qtd: 0, valor: 0 });
      const item = custos.get(c.sku);
      item.qtd += qtd;
      item.valor += valor;
    }

    const dados = escolhidos.map((p) => {
      const v = vendas.get(p.sku);
      const c = custos.get(p.sku);
      return {
        ean: p.ean,
        cod: p.sku,
        desc: p.desc,
        un: p.un,
        est: p.est.map((e) => Number(e.toFixed(3))),
        vt: Number(p.vt.toFixed(3)),
        venda: v && v.qtd > 0 ? Number((v.venda / v.qtd).toFixed(2)) : null,
        custo: c && c.qtd > 0 ? Number((c.valor / c.qtd).toFixed(2)) : null,
      };
    });

    const resposta = await fetch(
      `assets/relatorio-espaco-saudavel.html?v=${Date.now()}`);
    if (!resposta.ok) throw new Error('Modelo do relatório não encontrado.');
    const template = await resposta.text();

    const inicioArray = template.indexOf('[', template.indexOf('const D='));
    const html = template.slice(0, inicioArray)
      + JSON.stringify(dados)
      + template.slice(template.indexOf('];', inicioArray) + 1);

    botao.textContent = 'Publicando…';

    try {
      const link = await publicarTemporario(html, 'espaco-saudavel');
      botao.textContent = 'Aguardando o GitHub…';
      await esperarPublicacao(link);
      ui.toast('Relatório publicado: ' + link);
      window.open(link, '_blank');
    } catch (erroPublicacao) {
      console.warn(erroPublicacao);
      ui.toast('Não foi possível publicar (' + erroPublicacao.message
        + '). Abrindo localmente.', 'erro');
      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    }
  } catch (erro) {
    ui.toast(erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

async function iniciar() {
  const s = await sessao();
  if (!s) { telaLogin(); return; }

  const perfil = await meuPerfil();
  if (!perfil) { telaLogin('Sua conta não tem perfil de usuário.'); return; }

  const { data: lista } = await sb.from('arm_lojas').select('id, nome').order('nome');
  lojas = lista || [];
  lojaId = lojas[0]?.id || '';

  desenharTela();
  document.getElementById('quem').textContent = perfil.nome || '';
  await carregar();
}

iniciar();
