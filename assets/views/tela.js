// Produtos por estabelecimento: escolhe a loja e mantém produtos com estoque.
import { listar, criar, atualizar, excluir } from '../api.js?v=20261128a';
import * as ui from '../ui.js?v=20261128a';

export async function render(raiz, ctx) {
  ctx.setTitulo('Produtos por Estabelecimento');

  const podeEditar = ctx.pode('cotacao', 'editar') || ctx.pode('produtos', 'editar');

  const [lojas, vinculos] = await Promise.all([
    listar('arm_lojas', { ordem: 'nome' }),
    listar('produto_por_estabelecimento'),
  ]);

  const porLoja = {};
  for (const v of vinculos) {
    (porLoja[v.loja_id] = porLoja[v.loja_id] || []).push(v);
  }

  const produtosPorId = new Map();
  let atual = lojas[0] || null;

  raiz.innerHTML = `
    <div class="duas-colunas">
      <div class="cartao">
        <div class="cartao-topo"><h2>Estabelecimentos</h2></div>
        <div class="lista-usuarios">
          ${lojas.map((l) => `<button type="button" data-loja="${ui.esc(l.id)}"
              class="${atual && l.id === atual.id ? 'ativo' : ''}">
            <span><span class="nome">${ui.esc(l.nome)}</span><br>
              <span class="doc">${ui.esc(l.nome_fantasia || '—')}</span></span>
            <span class="sub">${(porLoja[l.id] || []).length}</span>
          </button>`).join('') || ui.vazio('Nenhum estabelecimento cadastrado.')}
        </div>
      </div>

      <div class="cartao">
        <div class="cartao-topo">
          <h2 id="titulo-loja">${atual ? ui.esc(atual.nome) : 'Produtos'}</h2>
          ${podeEditar && atual ? '<button type="button" class="botao-primario" id="adicionar">Adicionar produto</button>' : ''}
        </div>
        <div id="lista"></div>
      </div>
    </div>`;

  const alvo = raiz.querySelector('#lista');
  const titulo = raiz.querySelector('#titulo-loja');

  async function carregarProdutos(vinculosDaLoja) {
    const faltando = vinculosDaLoja
      .map((v) => v.produto_id)
      .filter((id) => !produtosPorId.has(id));

    if (faltando.length) {
      const produtos = await listar('produtos', {
        select: 'id, sku, ean, descricao, unidade',
        in: ['id', faltando],
      });
      for (const p of produtos) produtosPorId.set(p.id, p);
    }
  }

  async function desenhar(loja) {
    if (!loja) {
      alvo.innerHTML = ui.vazio('Escolha um estabelecimento.');
      return;
    }

    const itens = porLoja[loja.id] || [];
    if (!itens.length) {
      alvo.innerHTML = ui.vazio('Nenhum produto ligado a este estabelecimento.');
      return;
    }

    alvo.innerHTML = '<div class="carregando">Carregando…</div>';
    await carregarProdutos(itens);

    const totalEstoque = itens.reduce((s, v) => s + (Number(v.estoque) || 0), 0);

    alvo.innerHTML = `
      <div class="tabela-rolagem"><table>
        <thead><tr><th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th>
          <th class="num">Estoque</th><th></th></tr></thead>
        <tbody>
          ${itens.map((v) => {
            const p = produtosPorId.get(v.produto_id) || {};
            return `<tr>
              <td class="mono">${ui.esc(p.sku || '—')}</td>
              <td class="mono">${ui.esc(p.ean || '—')}</td>
              <td>${ui.esc(p.descricao || '—')}</td>
              <td>${ui.esc(p.unidade || '—')}</td>
              <td class="num">${ui.num(v.estoque, 3)}</td>
              <td class="acoes">${podeEditar
                ? `<button type="button" class="botao-pequeno"
                     data-estoque="${ui.esc(v.id)}">Estoque</button>
                   <button type="button" class="botao-pequeno botao-perigo"
                     data-remover="${ui.esc(v.id)}">Remover</button>`
                : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
        <tfoot><tr><th colspan="4" class="num">Total</th>
          <th class="num">${ui.num(totalEstoque, 3)}</th><th></th></tr></tfoot>
      </table></div>`;

    ligarAcoes(itens);
  }

  function ligarAcoes(itens) {
    for (const b of alvo.querySelectorAll('[data-estoque]')) {
      b.addEventListener('click', () => {
        const vinculo = itens.find((v) => v.id === b.dataset.estoque);
        if (!vinculo) return;
        const p = produtosPorId.get(vinculo.produto_id) || {};

        const { fechar, corpo } = ui.modal({
          titulo: `Estoque — ${p.sku || ''} ${p.descricao || ''}`.trim(),
          largura: '480px',
          corpo: `
            <label class="campo"><span>Quantidade em estoque</span>
              <input id="estoque" type="number" step="0.001"
                     value="${vinculo.estoque ?? 0}" autofocus></label>
            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const valor = Number(corpo.querySelector('#estoque').value) || 0;
          try {
            await atualizar('produto_por_estabelecimento', vinculo.id, {
              estoque: valor, atualizado_em: new Date().toISOString(),
            });
            ui.toast('Estoque atualizado.');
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
          ctx.recarregar();
        } catch (erro) { ui.toast(erro.message, 'erro'); }
      });
    }
  }

  for (const b of raiz.querySelectorAll('[data-loja]')) {
    b.addEventListener('click', async () => {
      const loja = lojas.find((x) => x.id === b.dataset.loja);
      raiz.querySelectorAll('[data-loja]').forEach((x) => x.classList.toggle('ativo', x === b));
      titulo.textContent = loja ? loja.nome : 'Produtos';
      await desenhar(loja);
    });
  }

  raiz.querySelector('#adicionar')?.addEventListener('click', () => {
    const ligados = new Set((porLoja[atual.id] || []).map((v) => v.produto_id));
    let escolhido = null;

    const { fechar, corpo } = ui.modal({
      titulo: 'Adicionar produto',
      largura: '720px',
      corpo: `
        <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
          <input type="search" id="busca" autofocus placeholder="digite para procurar"></label>
        <div id="resultados" style="max-height:320px;overflow:auto;margin-top:8px"></div>
        <div class="sub" id="selecionado" style="margin-top:8px"></div>
        <label class="campo" style="margin-top:10px"><span>Estoque inicial</span>
          <input id="estoque" type="number" step="0.001" value="0"></label>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="ok" disabled>Adicionar</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>`,
    });

    const busca = corpo.querySelector('#busca');
    const resultados = corpo.querySelector('#resultados');
    const selecionado = corpo.querySelector('#selecionado');
    const botaoOk = corpo.querySelector('#ok');
    let temporizador = null;

    async function procurar(termo) {
      const t = termo.trim();
      if (t.length < 2) {
        resultados.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
        return;
      }

      resultados.innerHTML = '<p class="sub">Procurando…</p>';
      try {
        const achados = await listar('produtos', {
          select: 'id, sku, ean, descricao, unidade',
          busca: t, ordem: 'sku', limite: 25,
        });

        const livres = achados.filter((p) => !ligados.has(p.id));
        if (!livres.length) {
          resultados.innerHTML = '<p class="sub">Nenhum produto encontrado (ou já ligado a este estabelecimento).</p>';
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
      clearTimeout(temporizador);
      temporizador = setTimeout(() => procurar(busca.value), 350);
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);
    botaoOk.addEventListener('click', async () => {
      if (!escolhido) return ui.toast('Escolha um produto.', 'erro');
      botaoOk.disabled = true;
      try {
        await criar('produto_por_estabelecimento', {
          loja_id: atual.id,
          produto_id: escolhido.id,
          estoque: Number(corpo.querySelector('#estoque').value) || 0,
        });
        fechar();
        ui.toast('Produto adicionado ao estabelecimento.');
        ctx.recarregar();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botaoOk.disabled = false;
      }
    });
  });

  await desenhar(atual);
}
