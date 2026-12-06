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
}


// --------------------------------------------------------- Análise de Preço de Venda
async function analiseDePrecos() {
  const botao = document.getElementById('analise-precos');
  if (!botao) return;

  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const { data: lojasLista } = await sb.from('arm_lojas')
      .select('id, nome').order('nome');

    const porLoja = {};
    const resumo = [];

    for (const loja of lojasLista || []) {
      const registros = await paginar(() => sb
        .from('produto_por_estabelecimento')
        .select('estoque, preco_online, preco_offline, custo_reposicao, '
          + 'custo_ultima_compra, produtos!inner(sku, descricao, unidade, ativo)')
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
    const linhas = await paginar(() => sb.from('produto_estoque_vendas_mensais')
      .select('sku, ean, descricao, unidade, loja_id, estoque, total_ano')
      .eq('ano', anoRef)
      .eq('categoria', CATEGORIA)
      .order('sku', { ascending: true }));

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

    // 3) venda média e custo médio (quando houver)
    const skus = escolhidos.map((p) => p.sku);
    const valores = new Map();

    for (let i = 0; i < skus.length; i += 100) {
      const lote = skus.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const { data } = await sb.from('produto_vendas_mensais')
        .select('sku:produto_id, quantidade, valor_venda, valor_lucro, produtos!inner(sku)')
        .eq('ano', anoRef)
        .in('produtos.sku', lote);

      for (const v of data || []) {
        const chave = v.produtos?.sku || v.sku;
        if (!valores.has(chave)) valores.set(chave, { qtd: 0, venda: 0, lucro: 0 });
        const item = valores.get(chave);
        item.qtd += Number(v.quantidade) || 0;
        item.venda += Number(v.valor_venda) || 0;
        item.lucro += Number(v.valor_lucro) || 0;
      }
    }

    const dados = escolhidos.map((p) => {
      const v = valores.get(p.sku);
      let venda = null;
      let custo = null;

      if (v && v.qtd > 0 && v.venda > 0) {
        venda = Number((v.venda / v.qtd).toFixed(2));
        const custoTotal = v.venda - v.lucro;
        if (custoTotal > 0) custo = Number((custoTotal / v.qtd).toFixed(2));
      }

      return {
        ean: p.ean,
        cod: p.sku,
        desc: p.desc,
        un: p.un,
        est: p.est.map((e) => Number(e.toFixed(3))),
        vt: Number(p.vt.toFixed(3)),
        venda,
        custo,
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
