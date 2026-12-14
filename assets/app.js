// Shell: login, layout e rota única.
import { sb, sair, sessao, meuPerfil, entrar, minhasPermissoes } from './api.js?v=20261205g';
import { SISTEMA } from './config.js?v=20261205g';
import * as ui from './ui.js?v=20261205g';
import * as estoque from './views/estoque.js?v=20261214f';
import * as tela from './views/tela.js?v=20261213d';
import * as relatorios from './views/relatorios.js?v=20261210b';
import * as dashboard from './views/dashboard.js?v=20261214b';

const app = document.getElementById('app');
let perfil = null;

const ROTULOS = {
  admin_sistema: 'Administrador do Sistema',
  administrador: 'Administrador',
  leitura: 'Leitura',
  fornecedor: 'Fornecedor',
  armazenados: 'Armazenados',
};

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
      perfil = await meuPerfil();
      if (!perfil) throw new Error('Sua conta não tem perfil de usuário.');
      perfil.permissoes = await minhasPermissoes();
      iniciarApp();
    } catch (erro) {
      await sair();
      telaLogin(erro.message);
    }
  });
}

function iniciarApp() {
  app.innerHTML = `
    <div class="app">
      <aside class="sidebar">
        <div class="marca"><span class="marca-icone">▣</span>${ui.esc(SISTEMA)}</div>
        <nav>
          <a class="nav-item" data-rota="dashboard" href="#/dashboard">
            <span class="icone">▥</span>Dashboard</a>
          <a class="nav-item" data-rota="inicio" href="#/inicio">
            <span class="icone">☰</span>Produtos por Estabelecimento</a>
          <a class="nav-item" data-rota="estoque" href="#/estoque">
            <span class="icone">▦</span>Estoque por Estabelecimento</a>
          <a class="nav-item" data-rota="mensal" href="mensal.html" target="_blank"
             rel="noopener">
            <span class="icone">▤</span>Estoque Atual e Quantidade Vendida
            <br>Por Mês Por Estabelecimento</a>
          <a class="nav-item" data-rota="relatorios" href="#/relatorios">
            <span class="icone">▧</span>Relatórios</a>
        </nav>
        <div class="sidebar-rodape">
          <div class="quem">${ui.esc(perfil.nome)}</div>
          <div class="papel">${ui.esc(ROTULOS[perfil.tipo] || perfil.tipo)}</div>
          <button type="button" id="sair">Sair</button>
        </div>
      </aside>
      <div class="conteudo">
        <header class="topbar"><h1 id="titulo">${ui.esc(SISTEMA)}</h1></header>
        <main id="view"><div class="carregando">Carregando…</div></main>
      </div>
    </div>`;

  document.getElementById('sair').addEventListener('click', async () => {
    await sair();
    perfil = null;
    telaLogin('Você saiu.');
  });

  window.addEventListener('hashchange', navegar);
  dashboard.preCarregar();
  navegar();
}

let geracaoNavegacao = 0;
async function navegar() {
  const minhaGeracao = ++geracaoNavegacao;
  const raiz = document.getElementById('view');
  if (!raiz) return;

  const ctx = {
    perfil,
    pode: (modulo, acao) => {
      const p = perfil.permissoes || {};
      if (p.admin) return true;
      const m = p[modulo];
      return !!(m && m[acao]);
    },
    irPara: (hash) => { location.hash = hash; },
    recarregar: () => navegar(),
    ativo: () => minhaGeracao === geracaoNavegacao,
    setTitulo: (texto) => {
      document.getElementById('titulo').textContent = texto;
      document.title = `${texto} · ${SISTEMA}`;
    },
  };

  raiz.innerHTML = '<div class="carregando">Carregando…</div>';

  const rota = (location.hash || '#/dashboard').replace(/^#\/?/, '').split('/')[0] || 'dashboard';
  for (const link of document.querySelectorAll('.nav-item')) {
    link.classList.toggle('ativo', link.dataset.rota === rota);
  }

  try {
    if (rota === 'dashboard') return await dashboard.render(raiz, ctx);
    if (rota === 'estoque') return await estoque.render(raiz, ctx);
    if (rota === 'relatorios') return await relatorios.render(raiz, ctx);
    return await tela.render(raiz, ctx);
  } catch (erro) {
    if (minhaGeracao !== geracaoNavegacao) return;
    raiz.innerHTML = `<div class="cartao"><h2>Não foi possível carregar</h2>
      <p class="sub">${ui.esc(erro.message)}</p></div>`;
  }
}

sb.auth.onAuthStateChange((evento) => {
  if (evento === 'SIGNED_OUT' && perfil) {
    perfil = null;
    telaLogin('Sessão encerrada.');
  }
});

(async function iniciar() {
  try {
    const s = await sessao();
    if (!s) return telaLogin();
    perfil = await meuPerfil();
    if (!perfil) {
      await sair();
      return telaLogin('Sua conta não tem perfil de usuário.');
    }
    perfil.permissoes = await minhasPermissoes();
    iniciarApp();
  } catch (erro) {
    telaLogin(erro.message);
  }
})();
