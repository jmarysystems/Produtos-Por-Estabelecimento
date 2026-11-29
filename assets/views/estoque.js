// Estoque por estabelecimento: colunas de estoque por loja, ordenação e Excel.
import { sb, listar, atualizar } from '../api.js?v=20261129d';
import * as ui from '../ui.js?v=20261129d';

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
  let pedido = 0;   // ignora respostas fora de ordem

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
            <option value="ruptura">RUPTURA (estoque zero)</option>
            <option value="baixo">ESTOQUE BAIXO (até 15 un.)</option>
            <option value="ambos">RUPTURA E ESTOQUE BAIXO</option>
            <option value="fornecedor">PRODUTOS POR FORNECEDOR</option>
          </select></label>
      </div>
    </div>

    <div class="cartao" id="bloco-fornecedor" hidden style="margin-bottom:16px">
      <div class="grade grade-2" style="max-width:820px">
        <label class="campo"><span>Fornecedor (CNPJ, nome fantasia ou razão social)</span>
          <input type="search" id="busca-fornecedor"
                 placeholder="digite para procurar o fornecedor"></label>
        <div class="campo"><span>&nbsp;</span>
          <div class="sub" id="fornecedor-escolhido">Nenhum fornecedor selecionado.</div></div>
      </div>
      <div id="resultado-fornecedor" style="margin-top:10px;max-height:260px;overflow:auto"></div>
    </div>

    <div class="cartao">
      <div class="cartao-topo">
        <h2>Estoque por estabelecimento</h2>
        <div class="linha-acoes">
          <span class="sub" id="resumo"></span>
          <button type="button" class="botao-pequeno" id="importar">Importar lista</button>
          <button type="button" class="botao-pequeno" id="imprimir">Imprimir relatório</button>
          <button type="button" class="botao-pequeno" id="exportar">Exportar Excel</button>
        </div>
      </div>
      <input type="file" id="arquivo" accept=".xlsx,.xls,.csv,.tsv,.txt" hidden>
      <div id="tabela"></div>
      <div class="linha-acoes" style="margin-top:12px;justify-content:center">
        <button type="button" class="botao-pequeno" id="mais" hidden>Carregar mais</button>
      </div>
    </div>`;

  const alvo = raiz.querySelector('#tabela');
  const resumo = raiz.querySelector('#resumo');
  const botaoMais = raiz.querySelector('#mais');
  const botaoExportar = raiz.querySelector('#exportar');
  const botaoImprimir = raiz.querySelector('#imprimir');
  const botaoImportar = raiz.querySelector('#importar');
  const campoArquivo = raiz.querySelector('#arquivo');
  let modoImportacao = 'padrao';
  let fornecedor = null;   // { id, nome }
  const filtro = raiz.querySelector('#filtro');
  const situacaoSelect = raiz.querySelector('#situacao');
  const campoSelect = raiz.querySelector('#campo');
  const ordenarSelect = raiz.querySelector('#ordenar');
  const blocoFornecedor = raiz.querySelector('#bloco-fornecedor');
  const buscaFornecedor = raiz.querySelector('#busca-fornecedor');
  const resultadoFornecedor = raiz.querySelector('#resultado-fornecedor');
  const fornecedorEscolhido = raiz.querySelector('#fornecedor-escolhido');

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
    if (ordenar === 'fornecedor') {
      if (!fornecedor) return { itens: [], total: 0, base: null };

      let q = sb.from('produtos')
        .select('id, sku, ean, descricao, unidade, '
          + 'produto_por_fornecedor!inner(fornecedor_id)', { count: 'exact' })
        .eq('produto_por_fornecedor.fornecedor_id', fornecedor.id);

      q = aplicarProdutoFiltros(q);

      const { data, count, error } = await q
        .order('sku').range(offset, offset + TAMANHO - 1);

      if (error) throw new Error(error.message);
      return { itens: data || [], total: count || 0, base: null };
    }

    if (ordenar === 'ruptura' || ordenar === 'baixo' || ordenar === 'ambos') {
      let q = sb.from('produtos')
        .select('id, sku, ean, descricao, unidade, produto_por_estabelecimento!inner(estoque)',
          { count: 'exact' });

      q = aplicarProdutoFiltros(q);

      if (ordenar === 'ruptura') {
        q = q.eq('produto_por_estabelecimento.estoque', 0);
      } else if (ordenar === 'baixo') {
        q = q.gt('produto_por_estabelecimento.estoque', 0)
          .lte('produto_por_estabelecimento.estoque', 15);
      } else {
        q = q.lte('produto_por_estabelecimento.estoque', 15);
      }

      const { data, count, error } = await q
        .order('sku').range(offset, offset + TAMANHO - 1);

      if (error) throw new Error(error.message);
      return { itens: data || [], total: count || 0, base: null };
    }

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
    const meuPedido = ++pedido;
    if (resetar) { carregados = []; vinculos = new Map(); }

    alvo.innerHTML = '<div class="carregando">Carregando…</div>';

    try {
      const resp = await pagina(resetar ? 0 : carregados.length);
      if (meuPedido !== pedido) return;      // resposta antiga: descarta

      carregados = carregados.concat(resp.itens);
      total = resp.total;
      await carregarVinculos(resp.itens, resp.base);
      desenhar();
    } catch (erro) {
      if (meuPedido !== pedido) return;
      alvo.innerHTML = `<div class="erro">${ui.esc(erro.message)}</div>`;
    }
  }

  // ---------------------------------------------------------------- tabela
  function desenhar() {
    const base = colunas.find((c) => c.id === ordenar);
    const rotulos = {
      ruptura: 'RUPTURA (estoque zero)',
      baixo: 'ESTOQUE BAIXO (até 15 un.)',
      ambos: 'RUPTURA E ESTOQUE BAIXO',
      fornecedor: fornecedor ? `FORNECEDOR: ${fornecedor.nome}` : 'PRODUTOS POR FORNECEDOR',
    };
    resumo.textContent = `${ui.num(carregados.length, 0)} de ${ui.num(total, 0)} produto(s)`
      + (base ? ` · ordenado por ${base.codigo}` : '')
      + (rotulos[ordenar] ? ` · ${rotulos[ordenar]}` : '');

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

  // ---------------------------------------------------------------- coleta
  async function coletar() {
    const linhas = [];
    const mapa = new Map();
    let offset = 0;
    let totalLido = 0;

    while (offset < Math.min(total || MAX_EXPORT, MAX_EXPORT)) {
      botaoExportar.textContent = `Lendo… ${totalLido}`;
      const resp = await pagina(offset);
      if (!resp.itens.length) break;

      for (const v of resp.base || []) mapa.set(`${v.produto_id}:${ordenar}`, v);

      const ids = resp.itens.map((p) => p.id);
      const faltam = ids.filter((id) => colunas.some((c) => !mapa.has(`${id}:${c.id}`)));

      if (faltam.length) {
        const { data } = await sb.from('produto_por_estabelecimento')
          .select('id, produto_id, loja_id, estoque')
          .in('produto_id', faltam);
        for (const v of data || []) mapa.set(`${v.produto_id}:${v.loja_id}`, v);
      }

      for (const p of resp.itens) {
        linhas.push({
          sku: p.sku || '',
          ean: p.ean || '',
          descricao: p.descricao || '',
          unidade: p.unidade || '',
          estoques: colunas.map((c) => {
            const v = mapa.get(`${p.id}:${c.id}`);
            return v ? Number(v.estoque) || 0 : 0;
          }),
        });
      }

      totalLido += resp.itens.length;
      offset += resp.itens.length;
      if (resp.itens.length < TAMANHO) break;
    }

    return linhas;
  }

  // ---------------------------------------------------------------- excel
  async function exportar() {
    if (exportando) return;
    exportando = true;
    botaoExportar.disabled = true;

    try {
      const linhas = await coletar();
      botaoExportar.textContent = 'Gerando arquivo…';

      const dados = [['SKU', 'EAN', 'Descrição', 'Un.',
        ...colunas.map((c) => `${c.codigo} - ${c.cidade}`)]];
      for (const l of linhas) dados.push([l.sku, l.ean, l.descricao, l.unidade, ...l.estoques]);

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(dados);
      planilha['!cols'] = [
        { wch: 12 }, { wch: 16 }, { wch: 48 }, { wch: 6 },
        ...colunas.map(() => ({ wch: 18 })),
      ];

      const livro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(livro, planilha, 'Estoque');

      const bytes = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `estoque-por-estabelecimento-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);

      ui.toast(`${linhas.length} produto(s) exportado(s).`);
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      exportando = false;
      botaoExportar.disabled = false;
      botaoExportar.textContent = 'Exportar Excel';
    }
  }

  // ---------------------------------------------------------------- relatório
  function statusDe(estoques) {
    const zeros = [];
    const baixos = [];
    let totalSku = 0;
    let maior = 0;
    let indiceMaior = 0;

    estoques.forEach((v, i) => {
      totalSku += v;
      if (v === 0) zeros.push(i);
      else if (v <= 15) baixos.push(i);
      if (v > maior) { maior = v; indiceMaior = i; }
    });

    const rotulo = (i) => `L${String(i + 1).padStart(2, '0')}`;

    if (zeros.length) {
      return {
        texto: `Ruptura ${zeros.map(rotulo).join(' / ')}`
          + (baixos.length ? ` / Baixo ${baixos.map(rotulo).join('-')}` : ''),
        cor: 'vermelho',
      };
    }
    if (baixos.length) {
      return { texto: `Repor ${baixos.map(rotulo).join(' / ')}`, cor: 'laranja' };
    }
    if (totalSku > 0 && maior / totalSku >= 0.6) {
      return { texto: `Concentrado na ${rotulo(indiceMaior)}`, cor: 'amarelo' };
    }
    if (maior >= 8000) {
      return { texto: 'Maior Volume da Rede', cor: 'verde' };
    }
    return { texto: 'Abastecimento Normal', cor: 'verde' };
  }

  function moedaNumero(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', {
      minimumFractionDigits: 3, maximumFractionDigits: 3,
    });
  }

  async function imprimir() {
    if (exportando) return;
    exportando = true;
    botaoImprimir.disabled = true;
    botaoImprimir.textContent = 'Preparando…';

    try {
      const linhas = await coletar();
      if (!linhas.length) { ui.toast('Nada para imprimir.', 'erro'); return; }

      const totaisLoja = colunas.map(
        (_, i) => linhas.reduce((s, l) => s + l.estoques[i], 0));
      const volume = totaisLoja.reduce((s, v) => s + v, 0);
      const indiceMaior = totaisLoja.indexOf(Math.max(...totaisLoja));
      const participacao = volume ? (totaisLoja[indiceMaior] / volume) * 100 : 0;

      const rupturas = [];
      const baixos = [];
      for (const l of linhas) {
        l.estoques.forEach((v, i) => {
          if (v === 0) rupturas.push(`${l.sku} (${colunas[i].codigo})`);
          else if (v <= 15) baixos.push(l.sku);
        });
      }

      const lojaOrdenada = ordenar === 'sku'
        ? null : colunas.find((c) => c.id === ordenar);

      const cabecalho = `
        <tr>
          <th>SKU</th><th>EAN</th><th>Descrição do Produto</th><th>Un.</th>
          ${colunas.map((c) => `<th class="num">${c.codigo}<br><span class="sub">${
            c.cidade}</span></th>`).join('')}
          <th class="num">Total SKU</th>
          <th>Status / Ação Recomendada</th>
        </tr>`;

      const corpo = linhas.map((l, indice) => {
        const totalSku = l.estoques.reduce((s, v) => s + v, 0);
        const st = statusDe(l.estoques);
        const celulas = l.estoques.map((v) => {
          const classe = v === 0 ? 'zero' : v <= 15 ? 'baixo' : '';
          return `<td class="num ${classe}">${moedaNumero(v)}</td>`;
        }).join('');

        return `<tr>
          <td class="mono">${l.sku}</td>
          <td class="mono">${l.ean}</td>
          <td>${l.descricao}</td>
          <td>${l.unidade}</td>
          ${celulas}
          <td class="num forte">${moedaNumero(totalSku)}</td>
          <td><span class="tag ${st.cor}">${st.texto}</span></td>
        </tr>`;
      }).join('');

      const rodape = `<tr class="subtotal">
        <td colspan="4">SUBTOTAL POR ESTABELECIMENTO (${linhas.length} SKUs)</td>
        ${totaisLoja.map((v) => `<td class="num">${moedaNumero(v)}</td>`).join('')}
        <td class="num">${moedaNumero(volume)}</td>
        <td>Participação da ${colunas[indiceMaior]?.codigo || ''}: ${
          participacao.toFixed(1).replace('.', ',')}%</td>
      </tr>`;

      const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório Executivo de Posição de Estoque</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:24px 26px;font-family:"Segoe UI",Arial,sans-serif;color:#111827;
       background:#fff;font-size:11px}
  h1{font-size:20px;margin:0 0 4px;color:#0f2744}
  .sub{color:#6b7280;font-size:10px;font-weight:400}
  .topo{display:flex;justify-content:space-between;align-items:flex-start;
        border-bottom:2px solid #0f2744;padding-bottom:10px;margin-bottom:14px}
  .topo .direita{text-align:right;font-size:10px;color:#374151;line-height:1.5}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}
  .card{border:1px solid #e5e7eb;border-top:3px solid #9ca3af;border-radius:6px;
        padding:8px 10px}
  .card.azul{border-top-color:#1d4ed8}
  .card.verde{border-top-color:#15803d}
  .card.vermelho{border-top-color:#b3261e}
  .card.laranja{border-top-color:#c2410c}
  .card .rot{font-size:8.5px;letter-spacing:.6px;color:#6b7280;text-transform:uppercase}
  .card .val{font-size:17px;font-weight:700;margin:3px 0 2px;color:#0f2744}
  .card .obs{font-size:8.5px;color:#6b7280;line-height:1.35}
  h2{font-size:11px;margin:0 0 8px;color:#0f2744;text-transform:uppercase;
     letter-spacing:.5px}
  table{width:100%;border-collapse:collapse}
  th,td{border:1px solid #d1d5db;padding:4px 6px;text-align:left}
  th{background:#0f2744;color:#fff;font-size:8.5px;text-transform:uppercase;
     letter-spacing:.4px}
  th .sub{color:#c7d2fe;font-size:7.5px}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  td.mono{font-family:ui-monospace,Consolas,monospace}
  td.zero{color:#b3261e;font-weight:700;background:#fdecea}
  td.baixo{color:#b45309;font-weight:700;background:#fef3c7}
  td.forte{font-weight:700;background:#f3f4f6}
  .tag{display:inline-block;padding:2px 6px;border-radius:4px;font-size:8px;
       font-weight:600}
  .tag.vermelho{background:#fdecea;color:#b3261e}
  .tag.laranja{background:#ffedd5;color:#b45309}
  .tag.amarelo{background:#fef9c3;color:#854d0e}
  .tag.verde{background:#dcfce7;color:#15803d}
  tr.subtotal td{background:#e5e7eb;font-weight:700;text-transform:uppercase;
                 font-size:8.5px}
  .rodape{margin-top:10px;font-size:8.5px;color:#6b7280}
  @page{size:A4 landscape;margin:10mm}
</style></head>
<body>
  <div class="topo">
    <div>
      <h1>Relatório Executivo de Posição de Estoque</h1>
      <div class="sub">Análise Comparativa por Estabelecimento${
        termo ? ` • Filtro: “${termo}”` : ''} (${linhas.length} SKUs)</div>
    </div>
    <div class="direita">
      Emissão: <strong>${new Date().toLocaleDateString('pt-BR')}</strong><br>
      Base: ${linhas.length} produtos${lojaOrdenada
        ? ` • Ordenado por ${lojaOrdenada.codigo}` : ''}
    </div>
  </div>

  <div class="cards">
    <div class="card azul">
      <div class="rot">Volume total analisado</div>
      <div class="val">${moedaNumero(volume)} un.</div>
      <div class="obs">Distribuídas entre ${colunas.length} estabelecimentos</div>
    </div>
    <div class="card verde">
      <div class="rot">Maior concentração</div>
      <div class="val">${colunas[indiceMaior]?.codigo || '—'} (${
        participacao.toFixed(1).replace('.', ',')}%)</div>
      <div class="obs">${moedaNumero(totaisLoja[indiceMaior])} un. em ${
        colunas[indiceMaior]?.cidade || ''}</div>
    </div>
    <div class="card vermelho">
      <div class="rot">Ruptura crítica (zero)</div>
      <div class="val">${rupturas.length} ocorrência(s)</div>
      <div class="obs">${rupturas.slice(0, 4).join(' • ') || 'Nenhuma ruptura'}</div>
    </div>
    <div class="card laranja">
      <div class="rot">Estoque baixo (≤ 15 un.)</div>
      <div class="val">${baixos.length} ocorrência(s)</div>
      <div class="obs">Risco imediato de falta de produto</div>
    </div>
  </div>

  <h2>1. Matriz detalhada de estoque por unidade</h2>
  <table>
    <thead>${cabecalho}</thead>
    <tbody>${corpo}</tbody>
    <tfoot>${rodape}</tfoot>
  </table>

  <div class="rodape">Documento gerado pelo sistema Produtos por Estabelecimento em ${
    new Date().toLocaleString('pt-BR')}.</div>

  <script>window.onload = function () { window.print(); };<\/script>
</body></html>`;

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups para imprimir.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      exportando = false;
      botaoImprimir.disabled = false;
      botaoImprimir.textContent = 'Imprimir relatório';
    }
  }

  // ---------------------------------------------------------------- importar
  botaoImportar.addEventListener('click', () => {
    const cabecalhosLojas = colunas.map((c) => `<th style="padding:8px 12px;
        text-align:center;font-weight:600;color:#374151;border-bottom:1px solid #e5e7eb">
        ${ui.esc(c.codigo)}<br>
        <span style="font-weight:400;color:#6b7280">${ui.esc(c.cidade)}</span></th>`).join('');

    const subLojas = colunas.map(() => `<th style="padding:6px 12px;text-align:center;
        font-weight:400;color:#6b7280;border-bottom:1px solid #e5e7eb">ESTOQUE</th>`).join('');

    const estilo = 'style="margin-top:14px;padding:14px 16px;background:#f8fafc;'
      + 'border:1px solid #e5e7eb;border-radius:8px;color:#4b5563;font-size:13px;'
      + 'line-height:1.55"';

    const { fechar, corpo } = ui.modal({
      titulo: 'Importar Lista',
      largura: '980px',
      corpo: `
        <div style="display:flex;justify-content:flex-end;margin-bottom:4px">
          <button type="button" id="cancelar-layout">Cancelar</button>
        </div>

        <div class="linha-acoes" style="margin-bottom:14px">
          <button type="button" class="botao-pequeno ativa" data-aba="padrao">
            Layout de Importação 01</button>
          <button type="button" class="botao-pequeno" data-aba="cadastro">
            Importar e Cadastrar Lista</button>
        </div>

        <div data-painel="padrao">
          <h2 style="font-size:24px;margin:6px 0 16px;color:#111827">Layout de Importação 01</h2>
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">SKU</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
                <th style="padding:6px 12px"></th>
                ${subLojas}
              </tr>
            </thead>
          </table>
          <div ${estilo}>
            <p style="margin:0 0 8px">A <strong>primeira linha</strong> do arquivo deve conter
              exatamente estes títulos — a ordem das colunas das lojas pode variar,
              o sistema identifica pelo nome.</p>
            <ul style="margin:0;padding-left:18px">
              <li><strong>SKU</strong> — código do produto (obrigatório)</li>
              <li><strong>LOJA 01 … LOJA 04</strong> — estoque de cada estabelecimento</li>
              <li>Formatos aceitos: <strong>.xlsx</strong>, <strong>.csv</strong> ou
                <strong>.tsv</strong></li>
              <li>Usa apenas produtos <strong>já cadastrados</strong>: SKUs desconhecidos
                são ignorados</li>
            </ul>
          </div>
        </div>

        <div data-painel="cadastro" hidden>
          <h2 style="font-size:24px;margin:6px 0 16px;color:#111827">Importar e Cadastrar Lista</h2>
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">SKU</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">EAN</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">DESCRIÇÃO</th>
                <th style="padding:8px 12px;text-align:left;font-weight:600;
                    color:#374151;border-bottom:1px solid #e5e7eb">UN.</th>
                ${cabecalhosLojas}
              </tr>
              <tr>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                <th style="padding:6px 12px"></th>
                ${subLojas}
              </tr>
            </thead>
          </table>
          <div ${estilo}>
            <p style="margin:0 0 8px">A <strong>primeira linha</strong> do arquivo deve conter
              exatamente estes títulos — a ordem das colunas das lojas pode variar,
              o sistema identifica pelo nome.</p>
            <ul style="margin:0;padding-left:18px">
              <li><strong>SKU</strong> — código do produto (obrigatório)</li>
              <li><strong>EAN</strong> — código de barras (se vazio, usa o SKU)</li>
              <li><strong>DESCRIÇÃO</strong> — nome do produto</li>
              <li><strong>UN.</strong> — unidade de venda (UN, KG, CX…)</li>
              <li><strong>LOJA 01 … LOJA 04</strong> — estoque de cada estabelecimento</li>
              <li>Formatos aceitos: <strong>.xlsx</strong>, <strong>.csv</strong> ou
                <strong>.tsv</strong></li>
            </ul>
            <p style="margin:10px 0 0">
              <strong>Como funciona:</strong> o sistema consulta o SKU.
              Se <strong>já existir</strong>, apenas atualiza o estoque.
              Se <strong>não existir</strong>, cadastra o produto com EAN, descrição e unidade
              e depois grava o estoque.</p>
          </div>
        </div>

        <div style="margin-top:16px">
          <button type="button" class="botao-primario" id="btn-importar">
            Importar lista</button>
        </div>`,
    });

    corpo.querySelector('#cancelar-layout').addEventListener('click', fechar);

    for (const aba of corpo.querySelectorAll('[data-aba]')) {
      aba.addEventListener('click', () => {
        modoImportacao = aba.dataset.aba;
        for (const a of corpo.querySelectorAll('[data-aba]')) {
          a.classList.toggle('ativa', a === aba);
        }
        for (const p of corpo.querySelectorAll('[data-painel]')) {
          p.hidden = p.dataset.painel !== modoImportacao;
        }
      });
    }

    corpo.querySelector('#btn-importar').addEventListener('click', () => {
      fechar();
      campoArquivo.click();
    });
  });

  campoArquivo.addEventListener('change', async () => {
    const arquivo = campoArquivo.files?.[0];
    if (!arquivo) return;

    const modoCadastro = modoImportacao === 'cadastro';

    try {
      ui.toast('Lendo arquivo…');
      const linhas = await lerArquivo(arquivo);
      if (!linhas.length) { ui.toast('Arquivo sem linhas.', 'erro'); return; }

      const cabecalho = linhas[0].map((c) => String(c || '').trim().toUpperCase());
      const indiceDe = (partes) => cabecalho.findIndex(
        (h) => partes.some((p) => h === p || h.includes(p)));

      const indiceEan = indiceDe(['EAN']);
      const indiceDescricao = indiceDe(['DESCRIÇÃO', 'DESCRICAO']);
      const indiceUnidade = indiceDe(['UN.', 'UN', 'UNIDADE']);

      const mapaColunas = colunas.map((c) => {
        let indice = cabecalho.findIndex((h) => h === (c.nome || '').toUpperCase());
        if (indice < 0) indice = cabecalho.findIndex((h) => h === c.codigo.toUpperCase());
        return indice;
      });

      if (mapaColunas.every((i) => i < 0)) {
        ui.toast('Cabeçalho sem as colunas das lojas.', 'erro');
        return;
      }

      const registros = [];
      for (const linha of linhas.slice(1)) {
        const sku = String(linha[0] || '').trim();
        if (!sku) continue;

        const estoques = {};
        colunas.forEach((c, i) => {
          if (mapaColunas[i] >= 0) {
            estoques[c.id] = Number(String(linha[mapaColunas[i]] ?? '')
              .replace(/\\./g, '').replace(',', '.')) || 0;
          }
        });

        registros.push({
          sku,
          estoques,
          ean: indiceEan >= 0 ? String(linha[indiceEan] || '').trim() : '',
          descricao: indiceDescricao >= 0 ? String(linha[indiceDescricao] || '').trim() : '',
          unidade: indiceUnidade >= 0 ? String(linha[indiceUnidade] || '').trim() : '',
        });
      }

      if (!registros.length) { ui.toast('Nenhum SKU no arquivo.', 'erro'); return; }

      const skus = [...new Set(registros.map((r) => r.sku))];
      const produtos = [];
      for (let i = 0; i < skus.length; i += 200) {
        const { data, error } = await sb.from('produtos')
          .select('id, sku').in('sku', skus.slice(i, i + 200));
        if (error) throw new Error(error.message);
        produtos.push(...(data || []));
      }

      const porSku = new Map(produtos.map((p) => [p.sku, p]));
      let criados = 0;

      if (modoCadastro) {
        const novos = [];
        const vistos = new Set();
        for (const r of registros) {
          if (porSku.has(r.sku) || vistos.has(r.sku)) continue;
          vistos.add(r.sku);
          novos.push({
            sku: r.sku,
            ean: r.ean || r.sku,
            descricao: r.descricao || `PRODUTO ${r.sku}`,
            unidade: r.unidade || 'UN',
            ativo: true,
            origem: 'estoque-import',
          });
        }

        for (let i = 0; i < novos.length; i += 100) {
          const { data, error } = await sb.from('produtos')
            .insert(novos.slice(i, i + 100)).select('id, sku');
          if (error && !String(error.message).includes('duplicate')) {
            throw new Error(error.message);
          }
          for (const p of data || []) porSku.set(p.sku, p);
          criados += (data || []).length;
        }
      }

      const semProduto = registros.filter((r) => !porSku.has(r.sku)).map((r) => r.sku);

      // vínculos existentes
      const ids = [...porSku.values()].map((p) => p.id);
      const existentes = new Map();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await sb.from('produto_por_estabelecimento')
          .select('id, produto_id, loja_id')
          .in('produto_id', ids.slice(i, i + 200));
        if (error) throw new Error(error.message);
        for (const v of data || []) existentes.set(`${v.produto_id}:${v.loja_id}`, v.id);
      }

      let inseridos = 0;
      let atualizados = 0;

      for (const r of registros) {
        const produto = porSku.get(r.sku);
        if (!produto) continue;

        for (const c of colunas) {
          const valor = r.estoques[c.id];
          if (valor === undefined) continue;

          const chave = `${produto.id}:${c.id}`;
          const idExistente = existentes.get(chave);

          if (idExistente) {
            const { error } = await sb.from('produto_por_estabelecimento')
              .update({ estoque: valor, atualizado_em: new Date().toISOString() })
              .eq('id', idExistente);
            if (error) throw new Error(error.message);
            atualizados += 1;
          } else {
            const { data, error } = await sb.from('produto_por_estabelecimento')
              .insert({ loja_id: c.id, produto_id: produto.id, estoque: valor })
              .select('id');
            if (error) throw new Error(error.message);
            if (data?.[0]) existentes.set(chave, data[0].id);
            inseridos += 1;
          }
        }
      }

      ui.toast(`${atualizados} estoque(s) atualizado(s)`
        + (inseridos ? ` · ${inseridos} novo(s)` : '')
        + (criados ? ` · ${criados} produto(s) cadastrado(s)` : '')
        + (semProduto.length ? ` · ${semProduto.length} SKU(s) sem cadastro` : ''));

      await carregar(true);
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      campoArquivo.value = '';
      modoImportacao = 'padrao';
    }
  });

  // ---------------------------------------------------------------- eventos
  botaoMais.addEventListener('click', () => {
    botaoMais.disabled = true;
    carregar(false).finally(() => { botaoMais.disabled = false; });
  });

  botaoExportar.addEventListener('click', exportar);
  botaoImprimir.addEventListener('click', imprimir);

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
    blocoFornecedor.hidden = ordenar !== 'fornecedor';

    if (ordenar === 'fornecedor') {
      if (fornecedor) {
        carregar(true);
      } else {
        alvo.innerHTML = ui.vazio('Escolha um fornecedor para ver os produtos.');
        resumo.textContent = '';
        buscaFornecedor.focus();
      }
      return;
    }

    carregar(true);
  });

  // ---------------------------------------------------------- fornecedor
  let temporizadorFornecedor = null;

  function escolherFornecedor(f) {
    fornecedor = f;
    fornecedorEscolhido.innerHTML = `<strong>${ui.esc(f.nome)}</strong>`
      + (f.documento ? ` <span class="sub">(${ui.esc(f.documento)})</span>` : '')
      + ' · <a href="#" id="limpar-fornecedor">limpar</a>';

    corpoLimpar();
    carregar(true);
  }

  function corpoLimpar() {
    const link = fornecedorEscolhido.querySelector('#limpar-fornecedor');
    if (!link) return;
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      fornecedor = null;
      fornecedorEscolhido.textContent = 'Nenhum fornecedor selecionado.';
      resultadoFornecedor.innerHTML = '';
      alvo.innerHTML = ui.vazio('Escolha um fornecedor para ver os produtos.');
    });
  }

  async function procurarFornecedor(termo) {
    const t = termo.trim();
    if (t.length < 2) {
      resultadoFornecedor.innerHTML = '<p class="sub">Digite ao menos 2 caracteres.</p>';
      return;
    }

    resultadoFornecedor.innerHTML = '<p class="sub">Procurando…</p>';

    try {
      const { data, error } = await sb.from('fornecedores')
        .select('id, razao_social, nome_fantasia, cnpj_cpf')
        .or(`razao_social.ilike.%${t}%,nome_fantasia.ilike.%${t}%,cnpj_cpf.ilike.%${t}%`)
        .order('razao_social')
        .limit(20);

      if (error) throw new Error(error.message);

      if (!data?.length) {
        resultadoFornecedor.innerHTML = '<p class="sub">Nenhum fornecedor encontrado.</p>';
        return;
      }

      resultadoFornecedor.innerHTML = `<div class="tabela-rolagem"><table>
        <thead><tr><th>Razão social</th><th>Nome fantasia</th><th>CNPJ/CPF</th><th></th></tr></thead>
        <tbody>${data.map((f) => `<tr>
          <td>${ui.esc(f.razao_social || '')}</td>
          <td>${ui.esc(f.nome_fantasia || '—')}</td>
          <td class="mono">${ui.esc(f.cnpj_cpf || '—')}</td>
          <td><button type="button" class="botao-pequeno"
                data-fornecedor="${ui.esc(f.id)}">Selecionar</button></td>
        </tr>`).join('')}</tbody>
      </table></div>`;

      for (const b of resultadoFornecedor.querySelectorAll('[data-fornecedor]')) {
        b.addEventListener('click', () => {
          const f = data.find((x) => x.id === b.dataset.fornecedor);
          if (!f) return;
          escolherFornecedor({
            id: f.id,
            nome: f.nome_fantasia || f.razao_social,
            documento: f.cnpj_cpf,
          });
          resultadoFornecedor.innerHTML = '';
        });
      }
    } catch (erro) {
      resultadoFornecedor.innerHTML = `<p class="sub">${ui.esc(erro.message)}</p>`;
    }
  }

  buscaFornecedor.addEventListener('input', () => {
    clearTimeout(temporizadorFornecedor);
    temporizadorFornecedor = setTimeout(() => procurarFornecedor(buscaFornecedor.value), 350);
  });

  await carregar(true);
}

// ------------------------------------------------------------------ arquivo
async function lerArquivo(arquivo) {
  const nome = arquivo.name.toLowerCase();

  if (nome.endsWith('.xlsx') || nome.endsWith('.xls')) {
    const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
    const buffer = await arquivo.arrayBuffer();
    const livro = XLSX.read(buffer, { type: 'array' });
    const planilha = livro.Sheets[livro.SheetNames[0]];
    return XLSX.utils.sheet_to_json(planilha, { header: 1, blankrows: false, raw: false });
  }

  const texto = await arquivo.text();
  return texto.split(/\r?\n/).filter((l) => l.trim()).map((linha) => {
    if (linha.includes('\t')) return linha.split('\t');
    if (linha.includes(';')) return linha.split(';');
    return linha.split(',');
  });
}
