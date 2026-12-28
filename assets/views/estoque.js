// Estoque por estabelecimento: colunas de estoque por loja, ordenação e Excel.
import { sb, listar, atualizar } from '../api.js?v=20261205g';
import * as ui from '../ui.js?v=20261205g';

const TAMANHO = 100;

// Busca por descrição: termos separados por espaço ou % (ex.: acucar%estrela),
// cada termo precisa aparecer, em qualquer ordem e com ou sem acento.
const VARIANTES = { a:'aáàâãä', e:'eéèêë', i:'iíìîï', o:'oóòôõö', u:'uúùûü', c:'cç', n:'nñ' };
const padroesDescricao = (t) => String(t || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .map((termo) => [...termo].map((ch) => VARIANTES[ch] ? `[${VARIANTES[ch]}]` : ch).join(''));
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

  let termoSku = '';
  let termoEan = '';
  let termoDescricao = '';
  let termoMarca = '';
  let marcaIds = null;   // null = sem filtro de marca
  let situacao = 'ativo';
  let ordenar = 'sku';          // 'sku' | id da loja
  let carregados = [];
  let vinculos = new Map();
  let temMais = false;
  let exportando = false;
  let pedido = 0;   // ignora respostas fora de ordem

  raiz.innerHTML = `
    <div class="cartao" style="margin-bottom:16px">
      <div class="grade grade-3" style="max-width:1200px">
        <label class="campo"><span>SKU</span>
          <input type="search" id="filtro-sku" placeholder="SKU exato"></label>
        <label class="campo"><span>EAN</span>
          <input type="search" id="filtro-ean" placeholder="EAN exato"></label>
        <label class="campo"><span>Descrição do Produto</span>
          <input type="search" id="filtro-descricao" placeholder="Descrição do produto"></label>
        <label class="campo"><span>Marca</span>
          <input type="search" id="filtro-marca" placeholder="Marca"></label>
        <label class="campo"><span>Situação</span>
          <select id="situacao">
            <option value="ativo" selected>Ativos</option>
            <option value="inativo">Inativos</option>
            <option value="todos">Todos</option>
          </select></label>
        <label class="campo"><span>Ordenar por</span>
          <select id="ordenar">
            <option value="sku" selected>SKU</option>
            ${colunas.map((c) => `<option value="${ui.esc(c.id)}">${
              ui.esc(c.codigo)} — maior estoque primeiro</option>`).join('')}
            <option value="ruptura">RUPTURA (estoque zero)</option>
            <option value="baixo">ESTOQUE BAIXO (até 15 un.)</option>
            <option value="ambos">RUPTURA E ESTOQUE BAIXO</option>
          </select></label>

        <label class="campo"><span>Fornecedor</span>
          <input type="search" id="busca-fornecedor"
                 placeholder="CNPJ, nome fantasia ou razão social"></label>
      </div>
    </div>

    <div class="cartao" id="painel-fornecedor" hidden style="margin-bottom:16px">
      <div class="sub" id="fornecedor-escolhido">Nenhum fornecedor selecionado.</div>
      <div id="resultado-fornecedor" style="margin-top:10px;max-height:260px;overflow:auto"></div>
    </div>


    <style>
      #painel-resumo .tabela-relatorio{width:100%;border-collapse:collapse;font-size:12px;background:#fff}
      #painel-resumo .tabela-relatorio thead th{background:#0f2744;color:#fff;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.3px;padding:8px;text-align:left;border:1px solid #2b3a4a;white-space:nowrap}
      #painel-resumo .tabela-relatorio tbody td{border:1px solid #2b3a4a;padding:6px 8px;vertical-align:middle;background:#fff}
      #painel-resumo .tabela-relatorio tbody tr:hover td{background:#fdf3c4}
      #painel-resumo .tabela-relatorio .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      #painel-resumo .tabela-relatorio tfoot td{background:#e5e7eb;font-weight:700;padding:7px 8px;border:1px solid #d1d5db}
      #painel-resumo .zero-mensal{color:#9ca3af}
      #painel-historico .tabela{width:100%;border-collapse:collapse;font-size:12px}
      #painel-historico .tabela th{background:#0f2744;color:#fff;font-size:10px;font-weight:600;text-transform:uppercase;padding:8px;text-align:left;border:1px solid #2b3a4a;white-space:nowrap}
      #painel-historico .tabela td{border:1px solid #2b3a4a;padding:6px 8px;background:#fff}
      #painel-historico .tabela .num{text-align:right;white-space:nowrap}
    </style>
    <div class="abas" style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
      ${[['basicos','Dados Básicos'],['resumo','Resumo'],['cadastro','Cadastro'],['historico','Histórico de Custo'],['ressarcimento','Ressarcimento']]
        .map(([id,rotulo],i)=>`<button type="button" class="botao-pequeno aba-estoque" data-aba="${id}" style="${i===0?'background:#2563eb;color:#fff;font-weight:600':''}">${rotulo}</button>`).join('')}
    </div>
    <div class="cartao" id="painel-resumo" hidden>
      <div class="cartao-topo"><h2>Resumo</h2></div>
      <div id="resumo-info" class="sub">Clique em um produto na aba Dados Básicos para ver o resumo.</div>
    </div>
    <div class="cartao" id="painel-cadastro" hidden>
      <div class="cartao-topo"><h2>Cadastro</h2><span class="sub" id="cadastro-resumo"></span></div>
      <div id="cadastro-conteudo" class="sub">Clique em um produto na aba Dados Básicos para ver o cadastro.</div>
    </div>
    <div class="cartao" id="painel-historico" hidden>
      <div class="cartao-topo"><h2>Histórico de Custo</h2><span class="sub" id="historico-resumo"></span></div>
      <div id="historico-conteudo" class="sub">Clique em um produto na aba Dados Básicos para ver o histórico de custo.</div>
    </div>
    <div class="cartao" id="painel-ressarcimento" hidden>
      <div class="cartao-topo"><h2>Ressarcimento</h2>
        <button type="button" class="botao-primario" id="ress-gerar">Gerar Cálculo</button></div>
      <div class="grade grade-3" style="max-width:1200px">
        <label class="campo"><span>Pesquisar produto (SKU, EAN ou descrição)</span>
          <input type="search" id="ress-busca" placeholder="SKU, EAN ou descrição"></label>
        <label class="campo"><span>Base do cálculo</span>
          <select id="ress-base">
            <option value="ultima-entrada" selected>Última entrada em cada loja</option>
            <option value="estoque">Estoque atual</option>
          </select></label>
        <label class="campo"><span>Fornecedor</span>
          <input type="text" id="ress-fornecedor" placeholder="Código — razão social"></label>
        <label class="campo"><span>Contato</span>
          <input type="text" id="ress-contato" placeholder="Nome do contato"></label>
      </div>
      <div id="ress-resultado" style="margin:10px 0;max-height:260px;overflow:auto"></div>
      <div id="ress-tabela"></div>
    </div>
    <div class="cartao" id="painel-basicos">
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
  const filtroSku = raiz.querySelector('#filtro-sku');
  const filtroEan = raiz.querySelector('#filtro-ean');
  const filtroDescricao = raiz.querySelector('#filtro-descricao');
  const filtroMarca = raiz.querySelector('#filtro-marca');
  const situacaoSelect = raiz.querySelector('#situacao');
  const ordenarSelect = raiz.querySelector('#ordenar');
  const blocoFornecedor = raiz.querySelector('#painel-fornecedor');
  const buscaFornecedor = raiz.querySelector('#busca-fornecedor');
  const resultadoFornecedor = raiz.querySelector('#resultado-fornecedor');
  const fornecedorEscolhido = raiz.querySelector('#fornecedor-escolhido');

  // ---------------------------------------------------------------- consulta
  function aplicarProdutoFiltros(q, prefixo = '') {
    const p = prefixo ? `${prefixo}.` : '';
    if (situacao !== 'todos') q = q.eq(`${p}ativo`, situacao === 'ativo');
    // SKU e EAN separados e exatos: 49045 no SKU retorna só o SKU 49045,
    // sem trazer produtos cujo EAN contém esse trecho.
    if (termoSku) q = q.eq(`${p}sku`, termoSku);
    if (termoEan) q = q.eq(`${p}ean`, termoEan);
    for (const padrao of padroesDescricao(termoDescricao)) q = q.filter(`${p}descricao`, 'imatch', padrao);
    if (marcaIds) q = q.in(`${p}marca_id`, marcaIds.length ? marcaIds : ['00000000-0000-0000-0000-000000000000']);
    return q;
  }

  async function pagina(offset) {
    if (ordenar === 'ruptura' || ordenar === 'baixo' || ordenar === 'ambos') {
      const colunasSelect = 'id, sku, ean, descricao, unidade, '
        + 'produto_por_estabelecimento!inner(estoque)'
        + (fornecedor ? ', produto_por_fornecedor!inner(fornecedor_id)' : '');

      let q = sb.from('produtos').select(colunasSelect);

      q = aplicarProdutoFiltros(q);
      if (fornecedor) {
        q = q.eq('produto_por_fornecedor.fornecedor_id', fornecedor.id);
      }

      if (ordenar === 'ruptura') {
        q = q.eq('produto_por_estabelecimento.estoque', 0);
      } else if (ordenar === 'baixo') {
        q = q.gt('produto_por_estabelecimento.estoque', 0)
          .lte('produto_por_estabelecimento.estoque', 15);
      } else {
        q = q.lte('produto_por_estabelecimento.estoque', 15);
      }

      const { data, error } = await q
        .order('sku').range(offset, offset + TAMANHO);

      if (error) throw new Error(error.message);
      const linhas = data || [];
      return { itens: linhas.slice(0, TAMANHO), temMais: linhas.length > TAMANHO, base: null };
    }

    if (ordenar === 'sku') {
      const colunasSelect = 'id, sku, ean, descricao, unidade'
        + (fornecedor ? ', produto_por_fornecedor!inner(fornecedor_id)' : '');

      let q = sb.from('produtos').select(colunasSelect);
      q = aplicarProdutoFiltros(q);
      if (fornecedor) {
        q = q.eq('produto_por_fornecedor.fornecedor_id', fornecedor.id);
      }
      const { data, error } = await q.order('sku').range(offset, offset + TAMANHO);
      if (error) throw new Error(error.message);
      const linhas = data || [];
      return { itens: linhas.slice(0, TAMANHO), temMais: linhas.length > TAMANHO, base: null };
    }

    // ordenado pelo estoque de uma loja
    const camposProduto = 'id, sku, ean, descricao, unidade'
      + (fornecedor ? ', produto_por_fornecedor!inner(fornecedor_id)' : '');

    let q = sb.from('produto_por_estabelecimento')
      .select(`id, estoque, produto_id, produtos!inner(${camposProduto})`)
      .eq('loja_id', ordenar);

    q = aplicarProdutoFiltros(q, 'produtos');
    if (fornecedor) {
      q = q.eq('produtos.produto_por_fornecedor.fornecedor_id', fornecedor.id);
    }
    const { data, error } = await q
      .order('estoque', { ascending: false })
      .range(offset, offset + TAMANHO);

    if (error) throw new Error(error.message);
    const linhas = (data || []).slice(0, TAMANHO);
    return {
      itens: linhas.map((v) => ({ ...v.produtos })),
      temMais: (data || []).length > TAMANHO,
      base: linhas,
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
      temMais = resp.temMais;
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
    };
    resumo.textContent = `${ui.num(carregados.length, 0)} produto(s) carregado(s)${temMais ? ' — há mais' : ''}`
      + (base ? ` · ordenado por ${base.codigo}` : '')
      + (rotulos[ordenar] ? ` · ${rotulos[ordenar]}` : '')
      + (fornecedor ? ` · ${fornecedor.nome}` : '');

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
          ${carregados.map((p) => `<tr data-produto="${ui.esc(p.id)}" style="cursor:pointer">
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

    botaoMais.hidden = !temMais;
    botaoMais.textContent = `Carregar mais (${carregados.length} carregados)`;
    ligar();
  }

  function ligar() {
    for (const tr of alvo.querySelectorAll('tr[data-produto]')) {
      tr.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-estoque]')) return;
        const produtoSel = carregados.find((p) => p.id === tr.dataset.produto);
        if (!produtoSel) return;
        for (const o of alvo.querySelectorAll('tr[data-produto]')) o.style.background = '';
        tr.style.background = '#e8f0fe';
        selecionarProduto(produtoSel);
      });
    }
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


  // ------------------------------------------- abas Resumo/Cadastro/Histórico
  for (const b of raiz.querySelectorAll('.aba-estoque')) {
    b.addEventListener('click', () => {
      for (const o of raiz.querySelectorAll('.aba-estoque')) {
        const ativa = o === b;
        o.style.background = ativa ? '#2563eb' : '';
        o.style.color = ativa ? '#fff' : '';
        o.style.fontWeight = ativa ? '600' : '';
      }
      for (const id of ['basicos', 'resumo', 'cadastro', 'historico', 'ressarcimento']) {
        raiz.querySelector(`#painel-${id}`).hidden = id !== b.dataset.aba;
      }
    });
  }
  function selecionarProduto(produtoSel) {
    mostrarResumo(produtoSel);
    mostrarCadastro(produtoSel);
    mostrarHistorico(produtoSel);
  }

  // ------------------------------------------- aba Histórico de Custos
  const historicoConteudo = raiz.querySelector('#historico-conteudo');
  const historicoResumo = raiz.querySelector('#historico-resumo');
  const nomeLoja = new Map(lojas.map((l) => [l.id, l.nome]));
  let historicoSku = '';
  let historicoProduto = null;
  let historicoLinhas = [];
  let historicoTemMais = false;

  function desenharHistorico() {
    historicoResumo.textContent =
      `${ui.num(historicoLinhas.length, 0)} entrada(s) carregada(s)${historicoTemMais ? ' — há mais' : ''}`;
    const ean = historicoProduto?.ean || '—';
    const unidade = (historicoProduto?.unidade || '—').toUpperCase();
    historicoConteudo.classList.remove('sub');
    historicoConteudo.innerHTML = `
      <div class="tabela-rolagem"><table class="tabela">
        <thead><tr>
          <th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th><th>Loja</th>
          <th class="num">Valor Custo</th><th>Data Entrada</th><th>Nº NF</th>
          <th>Série NF</th><th>Cód. Fornec.</th><th>Descrição Fornecedor</th>
          <th>Embal. Entrada</th><th class="num">Qtd NF Entrada</th>
        </tr></thead>
        <tbody>
          ${historicoLinhas.map((l) => `<tr>
            <td>${ui.esc(l.sku)}</td>
            <td>${ui.esc(ean)}</td>
            <td>${ui.esc(l.descricao || '—')}</td>
            <td>${ui.esc(unidade)}</td>
            <td>${ui.esc((nomeLoja.get(l.loja_id) || l.loja || '').replace(/^LOJA\s*/i, '') || '—')}</td>
            <td class="num">${ui.num(l.custo_atual, 2)}</td>
            <td>${ui.dataBR(l.data)}</td>
            <td>${ui.esc(l.numero_nf || '—')}</td>
            <td>${ui.esc(l.serie_nf || '—')}</td>
            <td>${ui.esc(l.cod_fornecedor || '—')}</td>
            <td>${ui.esc(l.fornecedor || '—')}</td>
            <td>${ui.esc(l.embal_entrada || '—')}</td>
            <td class="num">${l.qtd_nf_entrada == null ? '—' : ui.num(l.qtd_nf_entrada, 3)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
      ${historicoTemMais ? `<div style="margin-top:12px">
        <button type="button" class="botao-pequeno" id="historico-mais">
          Carregar mais (${ui.num(historicoLinhas.length, 0)} carregadas)</button></div>` : ''}`;
    historicoConteudo.querySelector('#historico-mais')
      ?.addEventListener('click', () => carregarHistorico(false));
  }

  async function carregarHistorico(reiniciar) {
    if (reiniciar) historicoLinhas = [];
    const TAMANHO = 100;
    const { data, error } = await sb.from('preco_analises')
      .select('id, data, loja, loja_id, sku, descricao, custo_atual, numero_nf, '
        + 'serie_nf, cod_fornecedor, fornecedor, embal_entrada, qtd_nf_entrada')
      .eq('sku', historicoSku)
      .order('data', { ascending: false })
      .order('id', { ascending: false })
      .range(historicoLinhas.length, historicoLinhas.length + TAMANHO);
    if (error) throw error;
    historicoTemMais = (data || []).length > TAMANHO;
    historicoLinhas = historicoLinhas.concat((data || []).slice(0, TAMANHO));
    desenharHistorico();
  }

  // ------------------------------------------- aba Cadastro
  // Mesmos dados da aba Cadastro de Produtos por Estabelecimento: uma linha
  // por loja (Loja | Preço de Custo = custo_atual mais recente | Preço On-Line
  // | % Marckup Cadastro | % Margem Praticada),
  // valores da análise mais recente do produto em cada loja; só a loja da
  // linha clicada fica editável.

  async function mostrarHistorico(produtoSel) {
    const sku = produtoSel.sku;
    const produtoId = produtoSel.id;
    const descricao = produtoSel.descricao || '';
    if (!sku) return;

    historicoSku = sku;
    historicoProduto = null;
    historicoResumo.textContent = '';
    historicoConteudo.classList.add('sub');
    historicoConteudo.innerHTML =
      `Consultando histórico de custo de <b>${ui.esc(sku)} — ${ui.esc(descricao)}</b>…`;

    try {
      let q = sb.from('produtos').select('id, sku, descricao, ean, unidade');
      q = produtoId ? q.eq('id', produtoId) : q.eq('sku', sku);
      const { data: produto } = await q.maybeSingle();
      historicoProduto = produto;

      await carregarHistorico(true);
      if (!historicoLinhas.length) {
        historicoConteudo.classList.add('sub');
        historicoConteudo.innerHTML =
          `<b>${ui.esc(sku)} — ${ui.esc(descricao)}</b><br>Nenhuma entrada encontrada.`;
        historicoResumo.textContent = '0 entrada(s)';
      }
    } catch (erro) {
      historicoConteudo.innerHTML =
        `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }
  const cadastroConteudo = raiz.querySelector('#cadastro-conteudo');
  const cadastroResumo = raiz.querySelector('#cadastro-resumo');
  async function mostrarCadastro(produtoSel) {
    const sku = produtoSel.sku;
    const produtoId = produtoSel.id;
    const lojaClicada = '';
    const descricao = produtoSel.descricao || '';
    if (!sku) return;

    cadastroResumo.textContent = `${sku} — ${descricao}`;
    cadastroConteudo.classList.add('sub');
    cadastroConteudo.innerHTML =
      `Consultando cadastro de <b>${ui.esc(sku)} — ${ui.esc(descricao)}</b>…`;

    try {
      let pid = produtoId;
      if (!pid) {
        const { data: produto } = await sb.from('produtos')
          .select('id').eq('sku', sku).maybeSingle();
        pid = produto?.id;
      }
      const { data: vinculos } = pid
        ? await sb.from('produto_por_estabelecimento')
          .select('id, loja_id, preco_online, estoque').eq('produto_id', pid)
        : { data: [] };
      const vinculoPorLoja = new Map((vinculos || []).map((v) => [v.loja_id, v]));

      const linhasCadastro = await Promise.all(lojas.map(async (loja) => {
        const { data } = await sb.from('preco_analises')
          .select('id, custo_atual, margem_lucro, margem_praticada, data, criado_em')
          .eq('loja_id', loja.id)
          .eq('sku', sku)
          .order('data', { ascending: false })
          .order('criado_em', { ascending: false })
          .limit(1)
          .maybeSingle();
        return { loja, linha: data || null, vinculo: vinculoPorLoja.get(loja.id) };
      }));

      const fmt = (v) => (v == null ? '—' : Number(v).toFixed(2).replace('.', ','));
      cadastroConteudo.classList.remove('sub');
      cadastroConteudo.innerHTML = `
        <div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr 1fr 1fr;gap:12px;
                    font-weight:600;margin-bottom:6px">
          <span>Loja</span><span>Estoque</span><span>Preço de Custo (R$)</span>
          <span>Preço On-Line (R$)</span>
          <span>% Marckup Cadastro</span><span>% Margem Praticada</span>
        </div>
        ${linhasCadastro.map(({ loja, linha, vinculo }) => {
          const selecionada = loja.id === lojaClicada;
          const estilo = 'background:#f1f5f9;font-weight:600';
          const estiloPreco = estilo;
          return `<div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr 1fr 1fr;
                      gap:12px;align-items:center;margin-bottom:8px">
            <span>${ui.esc(loja.nome)}${selecionada ? ' (selecionada)' : ''}</span>
            <input type="text" readonly
                   value="${vinculo?.estoque == null ? '—' : Number(vinculo.estoque).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(linha?.custo_atual)}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(vinculo?.preco_online)}" style="${estiloPreco}">
            <input type="text" readonly
                   value="${fmt(linha?.margem_lucro)}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(linha?.margem_praticada)}" style="${estilo}">
          </div>`;
        }).join('')}
        <p class="sub" style="margin-top:10px">Valores da linha mais recente da
          Análise de Preço de Venda para este produto em cada loja.</p>`;

    } catch (erro) {
      cadastroConteudo.innerHTML =
        `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }


  const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
    'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  async function mostrarResumo(produtoSel) {
    const alvo = raiz.querySelector('#resumo-info');
    if (!alvo) return;
    const produtoId = produtoSel.id;
    const lojaClicada = lojas[0]?.id || '';
    const sku = produtoSel.sku;
    const descricao = produtoSel.descricao || '';
    alvo.innerHTML = 'Consultando…';
    try {
      if (!produtoId || !sku) {
        alvo.innerHTML = `<b>${ui.esc(descricao)}</b><br>
          <span style="color:#b45309">Produto não vinculado ao cadastro — sem resumo.</span>`;
        return;
      }
      const hoje = new Date();
      const janela = [];
      for (let i = 0; i < 12; i++) {
        const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
        janela.push({ ano: d.getFullYear(), mes: d.getMonth() + 1 });
      }
      const anos = [...new Set(janela.map((m) => m.ano))];
      const [ppeResp, vendasResp, notasResp, produtoResp] = await Promise.all([
        sb.from('produto_por_estabelecimento')
          .select('loja_id, estoque, preco_online, custo_reposicao, custo_ultima_compra')
          .eq('produto_id', produtoId),
        sb.from('produto_vendas_mensais')
          .select('loja_id, ano, mes, quantidade, valor_venda')
          .eq('produto_id', produtoId).in('ano', anos),
        sb.from('preco_analises')
          .select('loja_id, data, qtd_nf_entrada, valor_compra, custo_atual')
          .eq('sku', sku).order('data', { ascending: false }).limit(1000),
        sb.from('produtos').select('sku, descricao, unidade, ean')
          .eq('id', produtoId).maybeSingle(),
      ]);
      const ppe = ppeResp.data || [];
      const vendas = vendasResp.data || [];
      const notas = notasResp.data || [];
      const produto = produtoResp.data || {};
      const num = (v) => Number(v) || 0;
      const brl = (v) => num(v).toLocaleString('pt-BR',
        { style: 'currency', currency: 'BRL' });
      const nu = (v, d = 0) => num(v).toLocaleString('pt-BR',
        { minimumFractionDigits: d, maximumFractionDigits: d });
      const cobFmt = (c) => (c == null ? 'sem giro' : c > 999 ? '>999 d' : `${nu(c)} d`);

      // giro set–nov/2026 por loja
      const giro = new Map();
      for (const v of vendas) {
        if (v.ano === 2026 && v.mes >= 9 && v.mes <= 11) {
          giro.set(v.loja_id, (giro.get(v.loja_id) || 0) + num(v.quantidade));
        }
      }
      const porLoja = lojas.map((loja) => {
        const v = ppe.find((x) => x.loja_id === loja.id) || {};
        const estoque = num(v.estoque);
        // custo da ultima entrada (custo_atual mais recente da loja);
        // sem entrada, cai para custo reposicao/ultima compra
        const ultimaNota = notas.find((n) => n.loja_id === loja.id && num(n.custo_atual) > 0);
        const custo = ultimaNota ? num(ultimaNota.custo_atual)
          : num(v.custo_reposicao) || num(v.custo_ultima_compra);
        const preco = num(v.preco_online);
        const media = (giro.get(loja.id) || 0) / 91;
        const cobertura = media > 0 ? estoque / media : null;
        let situacao = 'Saudável', cor = '#059669';
        if (estoque < 0) { situacao = 'Estoque negativo'; cor = '#dc2626'; }
        else if (cobertura != null && cobertura < 5) { situacao = 'Ruptura'; cor = '#dc2626'; }
        else if (cobertura != null && cobertura > 45) { situacao = 'Excesso'; cor = '#d97706'; }
        else if (media <= 0 && estoque > 0) { situacao = 'Sem giro'; cor = '#64748b'; }
        return { loja, estoque, custo, preco, media, cobertura,
          valorEstoque: Math.max(estoque, 0) * custo, situacao, cor,
          margem: preco > 0 && custo > 0 ? (preco - custo) / preco * 100 : null };
      });
      const totalEstoque = porLoja.reduce((s, l) => s + l.estoque, 0);
      const totalValor = porLoja.reduce((s, l) => s + l.valorEstoque, 0);
      const mediaTotal = porLoja.reduce((s, l) => s + l.media, 0);
      const clicada = porLoja.find((l) => l.loja.id === lojaClicada) || porLoja[0];

      // oportunidades
      const oportunidades = [];
      const origens = porLoja.filter((l) => l.cobertura != null && l.cobertura > 45);
      const destinos = porLoja.filter((l) => l.cobertura != null && l.cobertura < 5);
      for (const d of destinos) {
        const necessidade = d.media * 5 - d.estoque;
        const origem = origens.filter((o) => o.loja.id !== d.loja.id)
          .sort((a, b) => (b.estoque - b.media * 30) - (a.estoque - a.media * 30))[0];
        if (origem) {
          const qtd = Math.min(necessidade, origem.estoque - origem.media * 30);
          if (qtd > 0) oportunidades.push(
            `Transferir ${nu(qtd, 3)} un de ${origem.loja.nome} (excesso, ${cobFmt(origem.cobertura)}) para ${d.loja.nome} (ruptura, ${cobFmt(d.cobertura)}) — resolve sem comprar.`);
        } else {
          oportunidades.push(
            `Comprar ${nu(necessidade, 3)} un para ${d.loja.nome} (ruptura, ${cobFmt(d.cobertura)}; sem excesso em outra loja) — ${brl(necessidade * d.custo)} a custo.`);
        }
      }
      for (const o of origens) {
        if (!destinos.length) oportunidades.push(
          `${o.loja.nome} em excesso: ${nu(o.estoque, 3)} un, ${cobFmt(o.cobertura)} de cobertura, ${brl((o.estoque - o.media * 45) * o.custo)} parados acima de 45 dias.`);
      }
      for (const l of porLoja) {
        if (l.estoque < 0) oportunidades.push(
          `${l.loja.nome} com estoque negativo (${nu(l.estoque, 3)} un) — conferir entrada/baixa.`);
        if (l.preco > 0 && l.custo > 0 && l.preco <= l.custo) oportunidades.push(
          `${l.loja.nome} vendendo no custo ou abaixo: preço ${brl(l.preco)} x custo ${brl(l.custo)} (margem ${nu(l.margem, 2)}%).`);
        if (l.preco <= 0 && l.estoque > 0) oportunidades.push(
          `${l.loja.nome} sem preço de venda com ${nu(l.estoque, 3)} un em estoque.`);
        if (l.media <= 0 && l.estoque > 0) oportunidades.push(
          `${l.loja.nome} sem giro set–nov com ${nu(l.estoque, 3)} un (${brl(l.valorEstoque)}) parados.`);
      }
      if (!oportunidades.length) oportunidades.push(
        'Nenhuma oportunidade imediata: cobertura saudável nas lojas, sem excesso, ruptura ou preço no custo.');

      // compra x venda por mês (todas as lojas)
      const compraQtd = new Map(), compraValor = new Map();
      for (const n of notas) {
        const d = new Date(`${n.data}T00:00:00`);
        const k = `${d.getFullYear()}-${d.getMonth() + 1}`;
        compraQtd.set(k, (compraQtd.get(k) || 0) + num(n.qtd_nf_entrada));
        compraValor.set(k, (compraValor.get(k) || 0) + num(n.valor_compra));
      }
      const vendaQtd = new Map(), vendaValor = new Map();
      for (const v of vendas) {
        const k = `${v.ano}-${v.mes}`;
        vendaQtd.set(k, (vendaQtd.get(k) || 0) + num(v.quantidade));
        vendaValor.set(k, (vendaValor.get(k) || 0) + num(v.valor_venda));
      }
      const serie = (mapa) => janela.map(({ ano, mes }) => mapa.get(`${ano}-${mes}`) || 0);
      const linhaTabela = (rotulo, valores, fmt) => {
        const total = valores.reduce((s, v) => s + v, 0);
        return `<tr><td style="text-align:left;white-space:nowrap">${rotulo}</td>`
          + valores.map((v) => `<td class="num ${v ? '' : 'zero-mensal'}">${fmt(v)}</td>`).join('')
          + `<td class="num"><b>${fmt(total)}</b></td>`
          + `<td class="num"><b>${fmt(total / valores.length)}</b></td></tr>`;
      };
      const fmtQtd = (v) => nu(v, 3);
      const fmtValor = (v) => nu(v, 2);

      // rosca estoque a custo por loja
      const CORES = ['#2563eb', '#7c3aed', '#0891b2', '#d97706'];
      let off = 0;
      const segs = porLoja.map((l, idx) => {
        const p = totalValor > 0 ? l.valorEstoque / totalValor * 100 : 0;
        const seg = p > 0 ? `<circle cx="21" cy="21" r="15.915" fill="none"
          stroke="${CORES[idx % 4]}" stroke-width="6"
          stroke-dasharray="${Math.max(p - 0.4, 0.1)} ${100 - p + 0.4}"
          stroke-dashoffset="${25 - off}"><title>${ui.esc(l.loja.nome)}: ${nu(p, 1)}%</title></circle>` : '';
        off += p;
        return seg;
      }).join('');

      const kpi = (rotulo, valor, sub, hl) => `<div style="flex:1;min-width:150px;
        border:1px solid #e2e8f0;border-radius:14px;padding:14px;
        ${hl ? 'background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0' : 'background:#fff'}">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;opacity:.75">${rotulo}</div>
        <div style="font-size:22px;font-weight:800;margin:4px 0">${valor}</div>
        <div style="font-size:12px;opacity:.75">${sub}</div></div>`;

      alvo.innerHTML = `
        <div style="margin-bottom:10px">
          <b style="font-size:16px">${ui.esc(produto.sku || sku)} — ${ui.esc(produto.descricao || descricao)}</b>
          <span class="sub"> · ${ui.esc(produto.unidade || '')}${produto.ean ? ` · EAN ${ui.esc(produto.ean)}` : ''}</span>
        </div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          ${kpi('Estoque total', `${nu(totalEstoque, 3)} un`, 'somando as 4 lojas', false)}
          ${kpi('Valor em estoque (custo)', brl(totalValor), 'estoque x custo por loja', true)}
          ${kpi('Preço de venda', brl(clicada?.preco), ui.esc(clicada?.loja.nome || ''), false)}
          ${kpi('Custo', brl(clicada?.custo), clicada?.margem != null ? `margem ${nu(clicada.margem, 2)}%` : 'sem margem', false)}
          ${kpi('Cobertura', cobFmt(clicada?.cobertura), ui.esc(clicada?.loja.nome || ''), false)}
          ${kpi('Venda média/dia', nu(mediaTotal, 3), 'set–nov/2026, 4 lojas', false)}
        </div>
        <div style="display:grid;grid-template-columns:minmax(260px,1fr) 2fr;gap:14px;margin-bottom:14px">
          <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff">
            <h3 style="margin:0 0 12px">Estoque a custo por loja</h3>
            <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
              <svg width="170" height="170" viewBox="0 0 42 42" role="img">
                <circle cx="21" cy="21" r="15.915" fill="none" stroke="#e8edf5" stroke-width="6"/>${segs}
                <text x="21" y="20.5" text-anchor="middle" font-size="3.2" font-weight="700" fill="#0f172a">${brl(totalValor)}</text>
                <text x="21" y="25" text-anchor="middle" font-size="2.2" fill="#64748b">estoque a custo</text>
              </svg>
              <div style="display:grid;gap:8px;font-size:13px;flex:1;min-width:150px">
                ${porLoja.map((l, idx) => `<div style="display:flex;gap:8px;align-items:center">
                  <i style="width:12px;height:12px;border-radius:3px;background:${CORES[idx % 4]};display:inline-block"></i>
                  ${ui.esc(l.loja.nome)}<b style="margin-left:auto">${totalValor > 0 ? nu(l.valorEstoque / totalValor * 100, 1) : '0,0'}%</b></div>`).join('')}
              </div>
            </div>
          </div>
          <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff;overflow-x:auto">
            <h3 style="margin:0 0 12px">Produto por estabelecimento</h3>
            <table class="tabela-relatorio">
              <thead><tr><th>Loja</th><th class="num">Estoque</th>
                <th class="num">Estoque a custo</th><th class="num">Custo</th>
                <th class="num">Preço venda</th><th class="num">Margem</th>
                <th class="num">Venda média/dia</th><th class="num">Cobertura</th>
                <th>Situação</th></tr></thead>
              <tbody>${porLoja.map((l) => `<tr>
                <td>${ui.esc(l.loja.nome)}${l.loja.id === lojaClicada ? ' (selecionada)' : ''}</td>
                <td class="num ${l.estoque < 0 ? '' : ''}" ${l.estoque < 0 ? 'style="color:#dc2626;font-weight:700"' : ''}>${nu(l.estoque, 3)}</td>
                <td class="num">${brl(l.valorEstoque)}</td>
                <td class="num">${brl(l.custo)}</td>
                <td class="num">${brl(l.preco)}</td>
                <td class="num">${l.margem == null ? '—' : `${nu(l.margem, 2)}%`}</td>
                <td class="num">${nu(l.media, 3)}</td>
                <td class="num">${cobFmt(l.cobertura)}</td>
                <td style="color:${l.cor};font-weight:700">${l.situacao}</td></tr>`).join('')}
              </tbody>
              <tfoot><tr><td><b>Total</b></td>
                <td class="num"><b>${nu(totalEstoque, 3)}</b></td>
                <td class="num"><b>${brl(totalValor)}</b></td>
                <td colspan="4"></td>
                <td class="num"><b>${nu(mediaTotal, 3)}</b></td>
                <td colspan="2"></td></tr></tfoot>
            </table>
          </div>
        </div>
        <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff;margin-bottom:14px">
          <h3 style="margin:0 0 10px">Oportunidades</h3>
          <ul style="margin:0;padding-left:18px;line-height:1.7">
            ${oportunidades.map((o) => `<li>${ui.esc(o)}</li>`).join('')}
          </ul>
        </div>
        <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff">
          <h3 style="margin:0 0 12px">Compra x Venda por mês (4 lojas)</h3>
          <div style="overflow:auto">
            <table class="tabela-relatorio tabela-vendas">
              <thead><tr><th></th>
                ${janela.map(({ ano, mes }) => `<th class="num">${MESES_CURTOS[mes - 1]}/${ano}</th>`).join('')}
                <th class="num">Total<br>Período</th><th class="num">Média<br>Período</th>
              </tr></thead>
              <tbody>
                ${linhaTabela('Quantidade de Compra', serie(compraQtd), fmtQtd)}
                ${linhaTabela('Quantidade de Venda', serie(vendaQtd), fmtQtd)}
                ${linhaTabela('Valor de Compra', serie(compraValor), fmtValor)}
                ${linhaTabela('Valor de Venda', serie(vendaValor), fmtValor)}
              </tbody>
            </table>
          </div>
          <div class="sub" style="margin-top:6px">Compra das notas de entrada
            (quantidade e valor por nota); venda mensal do produto.
            Giro/cobertura: venda set–nov/2026 ÷ 91 dias; excesso acima de
            45 dias, ruptura abaixo de 5 dias.</div>
        </div>`;
    } catch (erro) {
      alvo.innerHTML = `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }


  // ---------------------------------------------------------------- coleta
  async function coletar() {
    const linhas = [];
    const mapa = new Map();
    let offset = 0;
    let totalLido = 0;

    while (offset < MAX_EXPORT) {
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
        [termoSku, termoEan, termoDescricao, termoMarca].filter(Boolean).length ? ` • Filtro: “${[termoSku, termoEan, termoDescricao, termoMarca].filter(Boolean).join(' / ')}”` : ''} (${linhas.length} SKUs)</div>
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
  filtroSku.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termoSku = limparTermo(filtroSku.value);
      carregar(true);
    }, 350);
  });
  filtroEan.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termoEan = limparTermo(filtroEan.value);
      carregar(true);
    }, 350);
  });
  filtroDescricao.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => {
      termoDescricao = filtroDescricao.value.trim();
      carregar(true);
    }, 350);
  });
  filtroMarca.addEventListener('input', () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(async () => {
      termoMarca = limparTermo(filtroMarca.value);
      if (!termoMarca) { marcaIds = null; carregar(true); return; }
      const { data } = await sb.from('arm_marcas').select('id')
        .ilike('descricao', `%${termoMarca}%`).limit(500);
      marcaIds = (data || []).map((m) => m.id);
      carregar(true);
    }, 350);
  });

  situacaoSelect.addEventListener('change', () => {
    situacao = situacaoSelect.value;
    carregar(true);
  });

  ordenarSelect.addEventListener('change', () => {
    ordenar = ordenarSelect.value;
    carregar(true);
  });

  // ---------------------------------------------------------- fornecedor
  let temporizadorFornecedor = null;

  function escolherFornecedor(f) {
    fornecedor = f;
    blocoFornecedor.hidden = false;
    fornecedorEscolhido.innerHTML = `<strong>Fornecedor:</strong> ${ui.esc(f.nome)}`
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
      blocoFornecedor.hidden = true;
      buscaFornecedor.value = '';
      carregar(true);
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
    blocoFornecedor.hidden = false;
    clearTimeout(temporizadorFornecedor);
    temporizadorFornecedor = setTimeout(() => procurarFornecedor(buscaFornecedor.value), 350);
  });

  // ------------------------------------------- aba Ressarcimento
  const itensRessarcimento = [];
  const buscaRess = raiz.querySelector('#ress-busca');
  const resultadoRess = raiz.querySelector('#ress-resultado');
  const tabelaRess = raiz.querySelector('#ress-tabela');
  const baseRess = raiz.querySelector('#ress-base');
  const fornecedorRess = raiz.querySelector('#ress-fornecedor');
  const contatoRess = raiz.querySelector('#ress-contato');
  const botaoGerarRess = raiz.querySelector('#ress-gerar');
  let temporizadorRess;
  const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const qtdFmt = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

  function qtdBase(item, lojaId) {
    return baseRess.value === 'estoque'
      ? (item.estoquePorLoja.get(lojaId) || 0)
      : (item.entradaPorLoja.get(lojaId)?.qtd || 0);
  }
  function totalItem(item) {
    const dif = Math.max(0, item.precoAtual - item.novoPreco);
    const qtd = lojas.reduce((s, l) => s + qtdBase(item, l.id), 0);
    return { dif, qtd, valor: dif * qtd };
  }
  function desenharRessarcimento() {
    if (!itensRessarcimento.length) {
      tabelaRess.innerHTML = '<div class="sub">Pesquise e adicione produtos para montar o cálculo.</div>';
      return;
    }
    let totalGeral = 0;
    const linhas = itensRessarcimento.map((item, i) => {
      const t = totalItem(item); totalGeral += t.valor;
      return `<tr><td>${ui.esc(item.sku)} — ${ui.esc(item.descricao)}</td><td>${ui.esc(item.ean || '—')}</td>
        <td class="num">${brl(item.precoAtual)}</td>
        <td class="num"><input type="text" inputmode="decimal" data-novo="${i}" value="${String(item.novoPreco).replace('.', ',')}" style="width:90px;text-align:right"></td>
        <td class="num">${brl(t.dif)}</td><td class="num">${qtdFmt(t.qtd)} un</td>
        <td class="num"><strong>${brl(t.valor)}</strong></td>
        <td><button type="button" class="botao-pequeno" data-remover="${i}">Remover</button></td></tr>`;
    }).join('');
    tabelaRess.innerHTML = `<table class="tabela"><thead><tr><th>SKU — Descrição</th><th>EAN</th><th>Preço atual</th><th>Novo preço</th><th>Diferença/un</th><th>Quantidade (${baseRess.value === 'estoque' ? 'estoque' : 'última entrada'})</th><th>Ressarcimento</th><th></th></tr></thead>
      <tbody>${linhas}</tbody><tfoot><tr><td colspan="6">TOTAL</td><td class="num">${brl(totalGeral)}</td><td></td></tr></tfoot></table>`;
    tabelaRess.querySelectorAll('[data-novo]').forEach((inp) => inp.addEventListener('change', () => {
      itensRessarcimento[Number(inp.dataset.novo)].novoPreco = Number(inp.value.replace(/\./g, '').replace(',', '.')) || 0;
      desenharRessarcimento();
    }));
    tabelaRess.querySelectorAll('[data-remover]').forEach((b) => b.addEventListener('click', () => {
      itensRessarcimento.splice(Number(b.dataset.remover), 1); desenharRessarcimento();
    }));
  }
  async function adicionarRessarcimento(produto) {
    if (itensRessarcimento.some((i) => i.sku === produto.sku)) return;
    const [{ data: ppe }, { data: notas }] = await Promise.all([
      sb.from('produto_por_estabelecimento').select('loja_id,estoque,preco_online,custo_ultima_entrada').eq('produto_id', produto.id),
      sb.from('preco_analises').select('loja_id,data,custo_atual,numero_nf,serie_nf,cod_fornecedor,fornecedor,qtd_nf_entrada')
        .eq('sku', produto.sku).order('data', { ascending: false }).order('criado_em', { ascending: false }).limit(200),
    ]);
    const estoquePorLoja = new Map((ppe || []).map((v) => [v.loja_id, Number(v.estoque) || 0]));
    const entradaPorLoja = new Map();
    for (const n of notas || []) if (!entradaPorLoja.has(n.loja_id)) entradaPorLoja.set(n.loja_id, { qtd: Number(n.qtd_nf_entrada) || 0, custo: Number(n.custo_atual) || 0, nf: n.numero_nf, serie: n.serie_nf, data: n.data, codFornecedor: n.cod_fornecedor, fornecedor: n.fornecedor });
    const precoAtual = Math.max(0, ...(ppe || []).map((v) => Number(v.preco_online) || 0));
    const custo = Math.max(0, ...(ppe || []).map((v) => Number(v.custo_ultima_entrada) || 0));
    itensRessarcimento.push({ ...produto, precoAtual, novoPreco: precoAtual, custo, estoquePorLoja, entradaPorLoja });
    const ultima = [...entradaPorLoja.values()][0];
    if (ultima && !fornecedorRess.value) fornecedorRess.value = `${ultima.codFornecedor || ''} — ${ultima.fornecedor || ''}`.trim();
    desenharRessarcimento();
  }
  buscaRess.addEventListener('input', () => {
    clearTimeout(temporizadorRess);
    temporizadorRess = setTimeout(async () => {
      const termo = limparTermo(buscaRess.value);
      if (termo.length < 2) { resultadoRess.innerHTML = ''; return; }
      const { data } = await sb.from('produtos').select('id,sku,ean,descricao,unidade').eq('ativo', true)
        .or(`sku.ilike.%${termo}%,ean.ilike.%${termo}%,descricao.ilike.%${termo}%`).order('sku').limit(30);
      resultadoRess.innerHTML = (data || []).map((p, i) =>
        `<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #e5e7eb">
          <span>${ui.esc(p.sku)} — ${ui.esc(p.descricao)} <span class="sub">${ui.esc(p.ean || '')}</span></span>
          <button type="button" class="botao-pequeno" data-add="${i}">Adicionar</button></div>`).join('')
        || '<div class="sub">Nenhum produto encontrado.</div>';
      resultadoRess.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => adicionarRessarcimento(data[Number(b.dataset.add)])));
    }, 350);
  });
  baseRess.addEventListener('change', desenharRessarcimento);
  desenharRessarcimento();

  botaoGerarRess.addEventListener('click', async () => {
    if (!itensRessarcimento.length) { alert('Adicione pelo menos um produto.'); return; }
    botaoGerarRess.disabled = true; botaoGerarRess.textContent = 'Gerando...';
    try {
      const hoje = new Date().toLocaleDateString('pt-BR');
      const baseTxt = baseRess.value === 'estoque' ? 'estoque em loja' : 'última entrada em cada loja';
      let totalGeral = 0, totalQtd = 0;
      const linhasItens = itensRessarcimento.map((item) => {
        const t = totalItem(item); totalGeral += t.valor; totalQtd += t.qtd;
        return `<tr><td>${ui.esc(item.sku)} — ${ui.esc(item.descricao)}</td><td>${ui.esc(item.ean || '—')}</td><td>${qtdFmt(t.qtd)} un</td><td>${brl(item.custo)}</td><td>${brl(t.dif)}</td><td><strong>${brl(t.valor)}</strong></td></tr>`;
      }).join('');
      const linhasLojas = lojas.map((loja) => {
        let totalLoja = 0;
        const celulas = itensRessarcimento.map((item) => {
          const qtd = qtdBase(item, loja.id);
          const valor = Math.max(0, item.precoAtual - item.novoPreco) * qtd; totalLoja += valor;
          const ent = item.entradaPorLoja.get(loja.id);
          return `<td>${qtdFmt(qtd)}</td><td>${brl(valor)}</td>`;
        }).join('');
        const nfs = [...new Set(itensRessarcimento.map((i) => i.entradaPorLoja.get(loja.id)?.nf).filter(Boolean))].join(', ');
        return `<tr><td>${ui.esc(loja.nome)}${nfs ? ` (NF ${ui.esc(nfs)})` : ''}</td>${celulas}<td><strong>${brl(totalLoja)}</strong></td></tr>`;
      }).join('');
      const cabItens = itensRessarcimento.map((i) => `<th>${ui.esc(i.sku)} (un)</th><th>Ressarcimento</th>`).join('');
      const primeiro = itensRessarcimento[0];
      const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ressarcimento — Claeck Supermercados</title><style>
body{font-family:Arial,Helvetica,sans-serif;background:#f3f5f8;color:#17202a;margin:0;padding:24px}main{max-width:980px;margin:auto;background:#fff;border-radius:14px;padding:32px;box-shadow:0 4px 24px rgba(0,0,0,.08)}
h1{color:#0f2744;margin:0 0 6px;font-size:26px}h2{color:#0f2744;margin:28px 0 10px;font-size:19px}.sub{color:#5b6b7a;margin-bottom:20px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}.card{background:#eef4fb;border:1px solid #cfdfef;border-radius:12px;padding:16px}.card b{display:block;font-size:24px;color:#0f2744;margin-top:4px}
.card.total{background:#0f2744;color:#fff}.card.total b{color:#fff}table{width:100%;border-collapse:collapse;margin-top:8px}th{background:#0f2744;color:#fff;text-align:left;padding:10px}
td{padding:10px;border-bottom:1px solid #dde5ec}td:not(:first-child),th:not(:first-child){text-align:right}tfoot td{font-weight:bold;background:#e5e7eb}
.nota{background:#fff8e1;border:1px solid #f0d48a;border-radius:10px;padding:14px;margin-top:22px}small{color:#5b6b7a}@media print{body{background:#fff;padding:0}main{box-shadow:none}}
</style></head><body><main>
<h1>Solicitação de ressarcimento — redução de preço de venda</h1>
<div class="sub">Claeck Supermercados · Fornecedor: <strong>${ui.esc(fornecedorRess.value || '—')}</strong>${contatoRess.value ? ` · Contato: ${ui.esc(contatoRess.value)}` : ''} · Base: ${baseTxt} · Data: ${hoje}</div>
<div class="cards"><div class="card">Preço de venda atual<b>${brl(primeiro.precoAtual)}</b></div>
<div class="card">Novo preço de venda<b>${brl(primeiro.novoPreco)}</b></div>
<div class="card">Diferença por unidade<b>${brl(Math.max(0, primeiro.precoAtual - primeiro.novoPreco))}</b></div>
<div class="card">Quantidade total (${itensRessarcimento.length} ${itensRessarcimento.length === 1 ? 'item' : 'itens'})<b>${qtdFmt(totalQtd)} un</b></div>
<div class="card total">Ressarcimento solicitado<b>${brl(totalGeral)}</b></div></div>
<h2>Itens</h2><table><thead><tr><th>SKU — Descrição</th><th>EAN</th><th>Quantidade</th><th>Custo última entrada</th><th>Diferença/un</th><th>Ressarcimento</th></tr></thead>
<tbody>${linhasItens}</tbody><tfoot><tr><td colspan="2">TOTAL</td><td>${qtdFmt(totalQtd)} un</td><td></td><td></td><td>${brl(totalGeral)}</td></tr></tfoot></table>
<h2>Quantidade e ressarcimento por loja</h2><table><thead><tr><th>Loja</th>${cabItens}<th>Total da loja</th></tr></thead><tbody>${linhasLojas}</tbody></table>
<div class="nota"><strong>Base do cálculo:</strong> diferença entre o preço de venda atual e o novo preço, aplicada sobre a quantidade da ${baseTxt} de cada item.</div>
<p><small>Documento gerado em ${hoje} a partir dos dados do sistema JMarySystems. Total: ${brl(totalGeral)}.</small></p>
</main></body></html>`;
      const { data: cfg } = await sb.from('config_publicacao').select('github_token').eq('id', 1).single();
      if (!cfg?.github_token) throw new Error('Token de publicação não configurado.');
      const agora = new Date();
      const carimbo = agora.toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const nome = `ressarcimento-${carimbo}.html`;
      const resp = await fetch(`https://api.github.com/repos/jmarysystems/temporario/contents/${nome}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${cfg.github_token}`, Accept: 'application/vnd.github+json' },
        body: JSON.stringify({ message: `Ressarcimento ${carimbo}`, content: btoa(unescape(encodeURIComponent(html))) }),
      });
      if (!resp.ok) throw new Error(`GitHub respondeu ${resp.status}`);
      const url = `https://www.jmarysystems.com.br/temporario/${nome}`;
      for (let i = 0; i < 36; i++) {
        try { const r = await fetch(url, { method: 'HEAD', cache: 'no-store' }); if (r.ok) break; } catch (e) { /* aguarda */ }
        await new Promise((r) => setTimeout(r, 5000));
      }
      window.open(url, '_blank');
    } catch (erro) { alert(`Não foi possível gerar: ${erro.message}`); }
    botaoGerarRess.disabled = false; botaoGerarRess.textContent = 'Gerar Cálculo';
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
