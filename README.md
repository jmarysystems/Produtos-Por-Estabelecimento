# Produtos por Estabelecimento

Liga produtos a cada loja e guarda o **estoque** daquela loja.

- **Estabelecimentos** — lista de lojas com a quantidade de produtos ligados
- **Produtos da loja** — SKU, EAN, descrição, unidade e **estoque**
- **Adicionar produto** — busca por SKU, EAN ou descrição e informa o estoque inicial

Tabela `produto_por_estabelecimento` (loja_id, produto_id, estoque).
Permissões pelos módulos **cotacao**/**produtos** do Controle de Acesso.
