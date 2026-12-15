// Relatório "Produtos Sem Venda": coleta ao vivo no Supabase e prepara os dados
// (lojas, categorias, maiores estoques e parados com margem alta) para o modelo
// assets/data/sem-venda-template.html.
import { sb } from '../api.js?v=20261205g';

const ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const dd = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

export async function coletarSemVenda(meses, dizer) {
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  const ano = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;
  const diasAno = Math.round((ontem - new Date(ano, 0, 1)) / 864e5) + 1;
  const iso = `${ontem.getFullYear()}-${String(ontem.getMonth() + 1).padStart(2, '0')}-${String(ontem.getDate()).padStart(2, '0')}`;

  dizer('Calculando no banco de dados (pode levar até 1 minuto)…');
  const { data, error } = await sb.rpc('relatorio_sem_venda', {
    p_ref: meses.map((m) => m.ano * 100 + m.mes),
    p_atual: ano * 100 + mesAtual,
    p_ontem: iso,
    p_dias_ano: diasAno,
  });
  if (error) throw new Error(error.message);
  if (!data || !data.L) throw new Error('o banco não devolveu dados para o relatório');

  const dias3 = meses.reduce((s, m) => s + new Date(m.ano, m.mes, 0).getDate(), 0);
  return {
    meta: {
      m3: meses.map((m) => ABREV[m.mes - 1]),
      per: `${ABREV[meses[0].mes - 1]}–${ABREV[meses[meses.length - 1].mes - 1]}`,
      atual: ABREV[mesAtual - 1],
      diasPer: dias3,
      diasAno,
      ano,
      ate: dd(ontem),
    },
    L: data.L, C: data.C || [], E: data.E || [], P: data.P || [],
  };
}

export function montarHtmlSemVenda(modelo, d, dataGeracao) {
  const m = d.meta;
  const troca = {
    '{{PER}}': m.per, '{{atual}}': m.atual.toLowerCase(), '{{ANO}}': String(m.ano),
    '{{DIASANO}}': String(m.diasAno), '{{ATE}}': m.ate, '{{GERADO}}': dataGeracao,
  };
  let html = modelo.replace('/*__DADOS__*/null', () => JSON.stringify(d).replace(/</g, '\\u003c'));
  for (const [chave, valor] of Object.entries(troca)) html = html.split(chave).join(valor);
  return html;
}
