// Estoque Atual e Quantidade Vendida por Mês por Estabelecimento.
import { sb, sessao, meuPerfil, entrar, sair } from './api.js?v=20261201c';
import { SISTEMA } from './config.js?v=20261201c';
import * as ui from './ui.js?v=20261201c';

const app = document.getElementById('app');
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

let lojas = [];
let lojaId = '';
let ano = String(new Date().getFullYear());
let busca = '';
let linhas = [];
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
}

async function buscarTudo(consulta) {
  const LOTE = 1000;
  const MAX = 30000;
  const acumulado = [];
  let inicio = 0;

  while (inicio < MAX) {
    const { data, error } = await consulta().range(inicio, inicio + LOTE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    acumulado.push(...data);
    if (data.length < LOTE) break;
    inicio += LOTE;
  }

  return acumulado;
}

function filtroBusca(termo) {
  const t = String(termo).replace(/[%,()]/g, ' ').trim();
  if (!t) return null;
  return `sku.ilike.%${t}%,ean.ilike.%${t}%,descricao.ilike.%${t}%`;
}

async function carregar() {
  const alvo = document.getElementById('alvo');
  if (!alvo) return;

  const meu = ++pedido;
  alvo.innerHTML = '<div class="carregando">Carregando…</div>';

  try {
    const buscaFiltro = filtroBusca(busca);

    // vendas mês a mês
    const vendas = await buscarTudo(() => {
      let q = sb.from('produto_vendas_mensais')
        .select('quantidade, mes, produtos!inner(sku, ean, descricao, unidade)')
        .eq('loja_id', lojaId)
        .eq('ano', Number(ano));

      if (buscaFiltro) q = q.or(buscaFiltro, { foreignTable: 'produtos' });
      return q.order('sku', { ascending: true, foreignTable: 'produtos' });
    });

    if (meu !== pedido) return;

    // estoque atual
    const estoques = await buscarTudo(() => {
      let q = sb.from('produto_por_estabelecimento')
        .select('estoque, produtos!inner(sku, ean, descricao, unidade)')
        .eq('loja_id', lojaId)
        .gt('estoque', 0);

      if (buscaFiltro) q = q.or(buscaFiltro, { foreignTable: 'produtos' });
      return q.order('sku', { ascending: true, foreignTable: 'produtos' });
    });

    if (meu !== pedido) return;

    linhas = { vendas, estoques };
    desenhar();
  } catch (erro) {
    if (meu !== pedido) return;
    alvo.innerHTML = `<div class="cartao"><h2>Não foi possível carregar</h2>
      <p class="sub">${ui.esc(erro.message)}</p></div>`;
  }
}

function desenhar() {
  const alvo = document.getElementById('alvo');
  const resumo = document.getElementById('resumo');

  const mapa = new Map();

  const pegar = (p) => {
    if (!mapa.has(p.sku)) {
      mapa.set(p.sku, {
        sku: p.sku, ean: p.ean || '', descricao: p.descricao || '',
        unidade: p.unidade || '', estoque: 0, meses: Array(12).fill(0), total: 0,
      });
    }
    return mapa.get(p.sku);
  };

  for (const l of linhas.estoques || []) {
    if (!l.produtos) continue;
    pegar(l.produtos).estoque += Number(l.estoque) || 0;
  }

  for (const l of linhas.vendas || []) {
    if (!l.produtos) continue;
    const item = pegar(l.produtos);
    const q = Number(l.quantidade) || 0;
    if (l.mes >= 1 && l.mes <= 12) {
      item.meses[l.mes - 1] += q;
      item.total += q;
    }
  }

  const lista = Array.from(mapa.values())
    .sort((a, b) => String(a.sku).localeCompare(String(b.sku)));

  if (resumo) resumo.textContent = `${ui.num ? ui.num(lista.length, 0) : lista.length} produto(s)`;

  if (!lista.length) {
    alvo.innerHTML = ui.vazio('Nenhum produto encontrado para esta loja/ano.');
    return;
  }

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
          ${lista.map((p) => `<tr>
            <td class="mono">${ui.esc(p.sku)}</td>
            <td class="mono">${ui.esc(p.ean || '—')}</td>
            <td>${ui.esc(p.descricao)}</td>
            <td>${ui.esc(p.unidade || '—')}</td>
            <td class="num">${numero(p.estoque)}</td>
            <td class="num">${numero(p.total / 365)}</td>
            ${p.meses.map((q) => `<td class="num ${q ? '' : 'zero-mensal'}">${numero(q)}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="4">Totais</td>
            <td class="num">${numero(lista.reduce((s, p) => s + p.estoque, 0))}</td>
            <td class="num">${numero(lista.reduce((s, p) => s + p.total, 0) / 365)}</td>
            ${MESES.map((_, i) => `<td class="num">${
              numero(lista.reduce((s, p) => s + p.meses[i], 0))}</td>`).join('')}
          </tr>
        </tfoot>
      </table>
    </div>`;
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
      · ${new Date().toLocaleDateString('pt-BR')}</div>
    ${tabela.outerHTML}
    <script>window.onload=function(){window.print()}<\/script>
    </body></html>`);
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
