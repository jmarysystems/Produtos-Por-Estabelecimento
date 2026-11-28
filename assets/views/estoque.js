// Estoque por estabelecimento: colunas de estoque por loja, ordenação e Excel.
import { sb, listar, atualizar } from '../api.js?v=20261128f';
import * as ui from '../ui.js?v=20261128f';

const TAMANHO = 100;
const MAX_EXPORT = 30000;

const separar = (loja) => {
  const nome = loja.nome || '';
  const partes = nome.split(' - ');
  if (partes.length > 1) {
    return { codigo: partes[0].trim(), cidade: partes.slice(1).join(' - ').trim() };
  }
  return { codigo: nome, cidade: loja.nome_fantasia || '' };
};

const limparTermo = (t) => String(t || '').replace(/[%,()]/g, ' ').trim();

export async function render(raiz, ctx) {
  ctx.setTitulo('Estoque por Estabelecimento');

  const podeEditar = ctx.pode('cotacao', 'editar') || ctx.pode('produtos', 'editar');

  const lojas = await listar('arm_lojas', { ordem: 'nome' });
  const colunas = lojas.map((l) => ({ ...l, ...separar(l) }));

  let termo = '';
  let campo = 'todos';
  let situacao = 'ativo';
  let ordenar = 'sku';          // 'sku' | id da loja
  let carregados = [];
  let vinculos = new Map();
  let total = 0;
  let exportando = false;

  raiz.innerHTML = `
    <div class="cartao" style="margin-bottom:16px">
      <div class="grade grade-3" style="max-width:1200px">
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
          </select></label>
        <label class="campo"><span>Ordenar por</span>
          <select id="ordenar">
            <option value="sku" selected>SKU</option>
            ${colunas.map((c) => `<option value="${ui.esc(c.id)}">${
              ui.esc(c.codigo)} — maior estoque primeiro</option>`).join('')}
          </select></label>
      </div>
    </div>

    <div class="cartao">
      <div class="cartao-topo">
        <h2>Estoque por estabelecimento</h2>
        <div class="linha-acoes">
          <span class="sub" id="resumo"></span>
          <button type="button" class="botao-pequeno" id="exportar">Exportar Excel</button>
        </div>
      </div>
      <div id="tabela"></div>
      <div class="linha-acoes" style="margin-top:12px;justify-content:center">
        <button type="button" class="botao-pequeno" id="mais" hidden>Carregar mais</button>
      </div>
    </div>`;

  const alvo = raiz.querySelector('#tabela');
  const resumo = raiz.querySelector('#resumo');
  const botaoMais = raiz.querySelector('#mais');
  const botaoExportar = raiz.querySelector('#exportar');
  const filtro = raiz.querySelector('#filtro');
  const situacaoSelect = raiz.querySelector('#situacao');
  const campoSelect = raiz.querySelector('#campo');
  const ordenarSelect = raiz.querySelector('#ordenar');

  // ---------------------------------------------------------------- consulta
  function aplicarProdutoFiltros(q, prefixo = '') {
    const p = prefixo ? `${prefixo}.` : '';
    if (situacao !== 'todos') q = q.eq(`${p}ativo`, situacao === 'ativo');
    if (termo) {
      if (campo === 'sku') q = q.eq(`${p}sku`, termo);
      else if (campo === 'ean') q = q.eq(`${p}ean`, termo);
      else if (campo === 'descricao') q = q.ilike(`${p}descricao`, `%${termo}%`);
      else if (prefixo) {
        q = q.or(`sku.ilike.%${termo}%,ean.ilike.%${termo}%,descricao.ilike.%${termo}%`,
          { foreignTable: prefixo });
      } else {
        q = q.or(`sku.ilike.%${termo}%,ean.ilike.%${termo}%,descricao.ilike.%${termo}%`);
      }
    }
    return q;
  }

  async function pagina(offset) {
    if (ordenar === 'sku') {
      let q = sb.from('produtos')
        .select('id, sku, ean, descricao, unidade', { count: 'exact' });
      q = aplicarProdutoFiltros(q);
      const { data, count, error } = await q.order('sku').range(offset, offset + TAMANHO - 1);
      if (error) throw new Error(error.message);
      return { itens: data || [], total: count || 0, base: null };
    }

    // ordenado pelo estoque de uma loja
    let q = sb.from('produto_por_estabelecimento')
      .select('id, estoque, produto_id, produtos!inner(id, sku, ean, descricao, unidade)',
        { count: 'exact' })
      .eq('loja_id', ordenar);

    q = aplicarProdutoFiltros(q, 'produtos');
    const { data, count, error } = await q
      .order('estoque', { ascending: false })
      .range(offset, offset + TAMANHO - 1);

    if (error) throw new Error(error.message);
    return {
      itens: (data || []).map((v) => ({ ...v.produtos })),
      total: count || 0,
      base: data || [],
    };
  }

  async function carregarVinculos(itens, base) {
    if (base) {
      for (const v of base) {
        vinculos.set(`${v.produto_id}:${ordenar}`, v);
      }
    }

    const ids = itens.map((p) => p.id).filter((id) => ![...vinculos.keys()].some(
      (chave) => chave.startsWith(`${id}:`) && chave.split(':')[1] !== ordenar));
    if (!ids.length) return;

    const { data, error } = await sb.from('produto_por_estabelecimento')
      .select('id, produto_id, loja_id, estoque')
      .in('produto_id', ids);

    if (error) throw new Error(error.message);
    for (const v of data || []) vinculos.set(`${v.produto_id}:${v.loja_id}`, v);
  }

  async function carregar(resetar) {
    if (resetar) { carregados = []; vinculos = new Map(); }

    alvo.innerHTML = '<div class="carregando">Carregando…</div>';

    try {
      const resp = await pagina(carregados.length);
      carregados = carregados.concat(resp.itens);
      total = resp.total;
      await carregarVinculos(resp.itens, resp.base);
      desenhar();
    } catch (erro) {
      alvo.innerHTML = `<div class="erro">${ui.esc(erro.message)}</div>`;
    }
  }

  // ---------------------------------------------------------------- tabela
  function desenhar() {
    const base = ordenar === 'sku' ? null : colunas.find((c) => c.id === ordenar);
    resumo.textContent = `${ui.num(carregados.length, 0)} de ${ui.num(total, 0)} produto(s)`
      + (base ? ` · ordenado por ${base.codigo}` : '');

    if (!carregados.length) {
      alvo.innerHTML = ui.vazio('Nenhum produto encontrado com esse filtro.');
      botaoMais.hidden = true;
      return;
    }

    const totais = new Map(colunas.map((c) => [c.id, 0]));
    for (const p of carregados) {
      for (const c of colunas) {
        const v = vinculos.get(`${p.id}:${c.id}`);
        if (v) totais.set(c.id, totais.get(c.id) + (Number(v.estoque) || 0));
      }
    }

    alvo.innerHTML = `
      <div class="tabela-rolagem"><table>
        <thead>
          <tr>
            <th rowspan="2">SKU</th>
            <th rowspan="2">EAN</th>
            <th rowspan="2">Descrição</th>
            <th rowspan="2">Un.</th>
            ${colunas.map((c) => `<th class="num ${c.id === ordenar ? 'ordenado' : ''}">${
              ui.esc(c.codigo)}<br><span class="sub">${ui.esc(c.cidade)}</span></th>`).join('')}
          </tr>
          <tr>
            ${colunas.map(() => '<th class="num sub">ESTOQUE</th>').join('')}
          </tr>
        </thead>
        <tbody>
          ${carregados.map((p) => `<tr>
            <td class="mono">${ui.esc(p.sku || '—')}</td>
            <td class="mono">${ui.esc(p.ean || '—')}</td>
            <td>${ui.esc(p.descricao || '')}</td>
            <td>${ui.esc(p.unidade || '')}</td>
            ${colunas.map((c) => {
              const v = vinculos.get(`${p.id}:${c.id}`);
              const valor = v ? Number(v.estoque) || 0 : null;
              if (valor === null) return '<td class="num sub">—</td>';
              const texto = ui.num(valor, 3);
              return `<td class="num">${podeEditar && v
                ? `<button type="button" class="botao-pequeno"
                     data-estoque="${ui.esc(v.id)}">${texto}</button>`
                : texto}</td>`;
            }).join('')}
          </tr>`).join('')}
        </tbody>
        <tfoot>
          <tr>
            <th colspan="4" class="num">Total desta página</th>
            ${colunas.map((c) => `<th class="num">${ui.num(totais.get(c.id) || 0, 3)}</th>`).join('')}
          </tr>
        </tfoot>
      </table></div>`;

    botaoMais.hidden = carregados.length >= total;
    botaoMais.textContent = `Carregar mais (${carregados.length} de ${total})`;
    ligar();
  }

  function ligar() {
    for (const b of alvo.querySelectorAll('[data-estoque]')) {
      b.addEventListener('click', () => {
        const id = b.dataset.estoque;
        let achado = null;
        for (const [chave, v] of vinculos.entries()) {
          if (v.id === id) { achado = { chave, ...v }; break; }
        }
        if (!achado) return;

        const [produtoId, lojaId] = achado.chave.split(':');
        const produto = carregados.find((p) => p.id === produtoId) || {};
        const loja = colunas.find((c) => c.id === lojaId) || {};

        const { fechar, corpo } = ui.modal({
          titulo: `Estoque — ${loja.codigo || ''} · ${produto.sku || ''}`.trim(),
          largura: '480px',
          corpo: `
            <p class="sub">${ui.esc(produto.descricao || '')}</p>
            <label class="campo"><span>Quantidade em estoque</span>
              <input id="estoque" type="number" step="0.001"
                     value="${achado.estoque ?? 0}" autofocus></label>
            <div class="linha-acoes" style="margin-top:12px">
              <button type="button" class="botao-primario" id="salvar">Salvar</button>
              <button type="button" id="cancelar">Cancelar</button>
            </div>`,
        });

        corpo.querySelector('#cancelar').addEventListener('click', fechar);
        corpo.querySelector('#salvar').addEventListener('click', async () => {
          const valor = Number(corpo.querySelector('#estoque').value) || 0;
          try {
            await atualizar('produto_por_estabelecimento', achado.id, {
              estoque: valor, atualizado_em: new Date().toISOString(),
            });
            vinculos.set(achado.chave, { ...achado, estoque: valor });
            ui.toast('Estoque atualizado.');
            fechar();
            desenhar();
          } catch (erro) { ui.toast(erro.message, 'erro'); }
        });
      });
    }
  }

  // ---------------------------------------------------------------- excel
  async function exportar() {
    if (exportando) return;
    exportando = true;
    botaoExportar.disabled = true;

    try {
      const linhas = [['SKU', 'EAN', 'Descrição', 'Un.',
        ...colunas.map((c) => `${c.codigo} - ${c.cidade}`)]];

      let offset = 0;
      let baixados = 0;
      const mapa = new Map();

      while (offset < Math.min(total || MAX_EXPORT, MAX_EXPORT)) {
        botaoExportar.textContent = `Exportando… ${baixados}`;
        const resp = await pagina(offset);
        if (!resp.itens.length) break;

        const base = resp.base || [];
        for (const v of base) mapa.set(`${v.produto_id}:${ordenar}`, v);

        const ids = resp.itens.map((p) => p.id);
        const faltam = ids.filter((id) => colunas.some(
          (c) => !mapa.has(`${id}:${c.id}`)));

        if (faltam.length) {
          const { data } = await sb.from('produto_por_estabelecimento')
            .select('id, produto_id, loja_id, estoque')
            .in('produto_id', faltam);
          for (const v of data || []) mapa.set(`${v.produto_id}:${v.loja_id}`, v);
        }

        for (const p of resp.itens) {
          linhas.push([
            p.sku || '', p.ean || '', p.descricao || '', p.unidade || '',
            ...colunas.map((c) => {
              const v = mapa.get(`${p.id}:${c.id}`);
              return v ? Number(v.estoque) || 0 : '';
            }),
          ]);
        }

        baixados += resp.itens.length;
        offset += resp.itens.length;
        if (resp.itens.length < TAMANHO) break;
      }

      botaoExportar.textContent = 'Gerando arquivo…';

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(linhas);
      planilha['!cols'] = [
        { wch: 12 }, { wch: 16 }, { wch: 48 }, { wch: 6 },
        ...colunas.map(() => ({ wch: 18 })),
      ];

      const livro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(livro, planilha, 'Estoque');

      const dados = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([dados], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `estoque-por-estabelecimento-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);

      ui.toast(`${baixados} produto(s) exportado(s).`);
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      exportando = false;
      botaoExportar.disabled = false;
      botaoExportar.textContent = 'Exportar Excel';
    }
  }

  // ---------------------------------------------------------------- eventos
  botaoMais.addEventListener('click', () => {
    botaoMais.disabled = true;
    carregar(false).finally(() => { botaoMais.disabled = false; });
  });

  botaoExportar.addEventListener('click', exportar);

  let temporizador = null;
  filtro.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termo = limparTermo(filtro.value);
      carregar(true);
    }, 350);
  });

  situacaoSelect.addEventListener('change', () => {
    situacao = situacaoSelect.value;
    carregar(true);
  });

  campoSelect.addEventListener('change', () => {
    campo = campoSelect.value;
    if (termo) carregar(true);
  });

  ordenarSelect.addEventListener('change', () => {
    ordenar = ordenarSelect.value;
    carregar(true);
  });

  await carregar(true);
}
