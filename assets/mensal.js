// Estoque Atual e Quantidade Vendida por Mês por Estabelecimento.
import { sb, sessao, meuPerfil, entrar, sair } from './api.js?v=20261201f';
import { SISTEMA } from './config.js?v=20261201f';
import * as ui from './ui.js?v=20261201f';

const app = document.getElementById('app');
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const PAGINA = 100;

let lojas = [];
let lojaId = '';
let ano = String(new Date().getFullYear());
let busca = '';
let itens = [];
let total = 0;
let pedido = 0;

const numero = (v) => (Number(v) || 0).toLocaleString('pt-BR', {
  minimumFractionDigits: 3, maximumFractionDigits: 3,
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
          <div class="grade grade-3" style="max-width:1200px">
            <label class="campo"><span>Loja</span>
              <select id="loja"></select></label>
            <label class="campo"><span>Ano</span>
              <select id="ano"></select></label>
            <label class="campo"><span>Filtrar</span>
              <input type="search" id="busca" placeholder="SKU, EAN ou descrição"></label>
          </div>
        </div>

        <div class="cartao">
          <div class="cartao-topo">
            <h2>Estoque Atual e Quantidade Vendida por Mês</h2>
            <div class="linha-acoes">
              <span class="sub" id="resumo"></span>
              <button type="button" class="botao-pequeno" id="imprimir">Imprimir</button>
              <button type="button" class="botao-pequeno" id="rupturas">
                Análise de Ruptura e Transferência</button>
            </div>
          </div>
          <div id="alvo"><div class="carregando">Carregando…</div></div>
        </div>
      </main>
    </div>`;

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

  let temporizador = null;
  document.getElementById('busca').addEventListener('input', (ev) => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { busca = ev.target.value.trim(); carregar(); }, 350);
  });

  document.getElementById('imprimir').addEventListener('click', imprimir);
  document.getElementById('rupturas').addEventListener('click', gerarRupturas);
}

function consulta() {
  let q = sb.from('produto_estoque_vendas_mensais')
    .select('*', { count: 'exact' })
    .eq('loja_id', lojaId)
    .eq('ano', Number(ano));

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
    const { data, error, count } = await consulta().range(itens.length, itens.length + PAGINA - 1);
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


// ------------------------------------------------ rupturas e transferências
function numeroBR(v, casas = 1) {
  return (Number(v) || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: casas, maximumFractionDigits: casas,
  });
}

async function paginar(montarConsulta) {
  const LOTE = 1000;
  const saida = [];
  let inicio = 0;

  for (;;) {
    const { data, error } = await montarConsulta().range(inicio, inicio + LOTE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    saida.push(...data);
    if (data.length < LOTE) break;
    inicio += LOTE;
    if (inicio > 40000) break;
  }

  return saida;
}

async function gerarRupturas() {
  const botao = document.getElementById('rupturas');
  const rotulo = botao.textContent;
  botao.disabled = true;
  botao.textContent = 'Gerando…';

  try {
    const anoRef = Number(ano);
    const DIAS = 365;
    const COBERTURA_DIAS = 15;

    // 1) produtos em ruptura (sem estoque mas com venda) em cada loja
    const rupturas = [];
    for (const loja of lojas) {
      // eslint-disable-next-line no-await-in-loop
      const linhasLoja = await paginar(() => sb
        .from('produto_estoque_vendas_mensais')
        .select('sku, ean, descricao, unidade, estoque, total_ano')
        .eq('loja_id', loja.id)
        .eq('ano', anoRef)
        .lte('estoque', 0)
        .gt('total_ano', 0)
        .order('sku', { ascending: true }));

      for (const l of linhasLoja) {
        rupturas.push({
          sku: l.sku, ean: l.ean, descricao: l.descricao, unidade: l.unidade,
          lojaId: loja.id, loja: loja.nome.split(' - ')[0],
          estoque: Number(l.estoque) || 0,
          totalAno: Number(l.total_ano) || 0,
          media: (Number(l.total_ano) || 0) / DIAS,
        });
      }
    }

    // 2) estoque das mesmas SKUs em outras lojas
    const skus = Array.from(new Set(rupturas.map((r) => r.sku)));
    const estoquePorSku = new Map();

    for (let i = 0; i < skus.length; i += 100) {
      const lote = skus.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await sb
        .from('produto_estoque_vendas_mensais')
        .select('sku, loja_id, estoque, total_ano')
        .eq('ano', anoRef)
        .in('sku', lote)
        .gt('estoque', 0);

      if (error) throw new Error(error.message);

      for (const l of data || []) {
        if (!estoquePorSku.has(l.sku)) estoquePorSku.set(l.sku, []);
        estoquePorSku.get(l.sku).push({
          lojaId: l.loja_id,
          estoque: Number(l.estoque) || 0,
          media: (Number(l.total_ano) || 0) / DIAS,
        });
      }
    }

    // 3) sugestões de transferência
    const sugestoes = [];
    for (const r of rupturas) {
      const origens = (estoquePorSku.get(r.sku) || [])
        .filter((o) => o.lojaId !== r.lojaId && o.estoque > 0)
        .sort((a, b) => b.estoque - a.estoque);

      if (!origens.length) continue;

      const falta = Math.ceil(r.media * COBERTURA_DIAS - r.estoque);
      const origem = origens[0];
      const sobra = Math.floor(origem.estoque - origem.media * COBERTURA_DIAS);

      if (sobra <= 0) continue;

      const qtd = Math.min(sobra, Math.max(falta, Math.ceil(r.media * 7)));

      sugestoes.push({
        sku: r.sku, descricao: r.descricao, unidade: r.unidade,
        origem: (lojas.find((l) => l.id === origem.lojaId)?.nome || '')
          .split(' - ')[0],
        destino: r.loja,
        qtd,
        estoqueDestino: r.estoque,
        mediaDestino: r.media,
        estoqueOrigem: origem.estoque,
        mediaOrigem: origem.media,
      });
    }

    abrirRelatorioRupturas(rupturas, sugestoes, anoRef);
  } catch (erro) {
    ui.toast(erro.message, 'erro');
  } finally {
    botao.disabled = false;
    botao.textContent = rotulo;
  }
}

function abrirRelatorioRupturas(rupturas, sugestoes, anoRef) {
  const hoje = new Date().toLocaleDateString('pt-BR');
  const totalRuptura = rupturas.length;
  const totalSugestoes = sugestoes.length;
  const totalUnidades = sugestoes.reduce((s, x) => s + x.qtd, 0);

  const linhasRuptura = rupturas.map((r) => `
    <tr>
      <td class="mono">${ui.esc(r.sku)}</td>
      <td>${ui.esc(r.descricao || '')}</td>
      <td>${ui.esc(r.loja)}</td>
      <td class="n">${numeroBR(r.estoque, 3)}</td>
      <td class="n">${numeroBR(r.totalAno, 0)}</td>
      <td class="n">${numeroBR(r.media, 2)}</td>
      <td><span class="b Ruptura">Ruptura</span></td>
    </tr>`).join('');

  const linhasSugestao = sugestoes.map((s) => `
    <tr>
      <td class="mono">${ui.esc(s.sku)}</td>
      <td>${ui.esc(s.descricao || '')}</td>
      <td>${ui.esc(s.origem)}</td>
      <td>${ui.esc(s.destino)}</td>
      <td class="n"><b>${numeroBR(s.qtd, 0)}</b></td>
      <td class="n">${numeroBR(s.estoqueOrigem, 0)}</td>
      <td class="n">${numeroBR(s.estoqueDestino, 3)}</td>
      <td class="n">${numeroBR(s.mediaDestino, 2)}</td>
    </tr>`).join('');

  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Transferências entre Lojas e Rupturas – Claeck Supermercado</title>
<link rel="stylesheet" href="assets/rupturas.css?v=20261201f">
</head>
<body>
<header>
  <h1>Transferências entre Lojas e Rupturas – Claeck Supermercado</h1>
  <p>Relatório 219 (estoque atual e vendas por mês) · vendas de 01/01 a 31/12/${anoRef}
     · estoque atual · Lojas 1 a 4 · gerado em ${hoje}</p>
</header>

<nav id="nav">
  <button class="on" data-tab="resumo">Resumo</button>
  <button data-tab="sugestoes">Transferências sugeridas</button>
  <button data-tab="rupturas">Rupturas</button>
</nav>

<main>
  <section class="tab on" id="tab-resumo">
    <div class="cards">
      <div class="card r"><small>Produtos em ruptura</small><b>${numeroBR(totalRuptura, 0)}</b></div>
      <div class="card a"><small>Transferências sugeridas</small><b>${numeroBR(totalSugestoes, 0)}</b></div>
      <div class="card g"><small>Unidades a transferir</small><b>${numeroBR(totalUnidades, 0)}</b></div>
      ${lojas.map((l) => {
        const qtd = rupturas.filter((r) => r.lojaId === l.id).length;
        return `<div class="card"><small>${ui.esc(l.nome)}</small><b>${numeroBR(qtd, 0)}</b></div>`;
      }).join('')}
    </div>

    <div class="box">
      <p><b>Como ler este relatório</b></p>
      <ul>
        <li><b>Ruptura</b>: produto com venda no ano e estoque atual zerado ou negativo.</li>
        <li><b>Transferência sugerida</b>: a loja com maior sobra envia para a loja em ruptura,
            cobrindo ${15} dias de venda (mínimo de 7 dias).</li>
        <li>Sobra da origem = estoque − (venda média diária × 15 dias).</li>
        <li>Confira o saldo físico antes de efetivar cada transferência.</li>
      </ul>
    </div>

    <h2>Resumo por loja</h2>
    <div class="box">
      <table>
        <thead><tr>
          <th>Loja</th><th class="n">Rupturas</th><th class="n">A receber</th>
          <th class="n">A enviar</th>
        </tr></thead>
        <tbody>
          ${lojas.map((l) => {
            const nome = l.nome.split(' - ')[0];
            const rec = sugestoes.filter((s) => s.destino === nome).length;
            const env = sugestoes.filter((s) => s.origem === nome).length;
            return `<tr><td>${ui.esc(l.nome)}</td>
              <td class="n">${numeroBR(rupturas.filter((r) => r.lojaId === l.id).length, 0)}</td>
              <td class="n">${numeroBR(rec, 0)}</td>
              <td class="n">${numeroBR(env, 0)}</td></tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  </section>

  <section class="tab" id="tab-sugestoes">
    <h2>Transferências sugeridas</h2>
    <div class="tools">
      <input id="filtro-sug" type="search" placeholder="SKU, produto ou loja">
      <button type="button" onclick="window.print()">Imprimir</button>
    </div>
    <div class="box">
      <table id="tab-sugestoes-tabela">
        <thead><tr>
          <th>Código</th><th>Produto</th><th>Origem</th><th>Destino</th>
          <th class="n">Qtd. a transferir</th><th class="n">Estoque origem</th>
          <th class="n">Estoque destino</th><th class="n">Méd. diária destino</th>
        </tr></thead>
        <tbody>${linhasSugestao || '<tr><td colspan="8">Nenhuma transferência sugerida.</td></tr>'}</tbody>
      </table>
    </div>
  </section>

  <section class="tab" id="tab-rupturas">
    <h2>Rupturas</h2>
    <div class="tools">
      <input id="filtro-rup" type="search" placeholder="SKU, produto ou loja">
      <button type="button" onclick="window.print()">Imprimir</button>
    </div>
    <div class="box">
      <table id="tab-rupturas-tabela">
        <thead><tr>
          <th>Código</th><th>Produto</th><th>Loja</th>
          <th class="n">Estoque atual</th><th class="n">Venda no ano</th>
          <th class="n">Méd. diária</th><th>Situação</th>
        </tr></thead>
        <tbody>${linhasRuptura || '<tr><td colspan="7">Nenhuma ruptura encontrada.</td></tr>'}</tbody>
      </table>
    </div>
  </section>
</main>

<footer>Sugestões geradas a partir do relatório 219 do ERP.
  Confira o saldo físico antes de efetivar cada transferência.</footer>

<script>
document.getElementById('nav').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  document.querySelectorAll('#nav button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((s) => {
    s.classList.toggle('on', s.id === 'tab-' + b.dataset.tab);
  });
});

function ligarFiltro(idCampo, idTabela) {
  const campo = document.getElementById(idCampo);
  const tabela = document.getElementById(idTabela);
  if (!campo || !tabela) return;
  campo.addEventListener('input', () => {
    const termo = campo.value.trim().toLowerCase();
    tabela.querySelectorAll('tbody tr').forEach((tr) => {
      tr.style.display = !termo || tr.textContent.toLowerCase().includes(termo) ? '' : 'none';
    });
  });
}
ligarFiltro('filtro-sug', 'tab-sugestoes-tabela');
ligarFiltro('filtro-rup', 'tab-rupturas-tabela');
<\/script>
</body></html>`;

  const janela = window.open('', '_blank');
  if (!janela) { ui.toast('Libere pop-ups para ver o relatório.', 'erro'); return; }
  janela.document.write(html);
  janela.document.close();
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
