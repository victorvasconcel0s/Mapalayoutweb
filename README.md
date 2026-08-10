# Prancha Cartográfica

Aplicação web para gerar **mapas de localização municipal** com dados públicos das APIs do **IBGE**.

Permite selecionar qualquer município brasileiro, personalizar a prancha e exportá-la como PNG em alta resolução.

> Projeto independente, sem vínculo oficial com o IBGE.

## Funcionalidades

- Seleção de estado e município;
- destaque do município com cor personalizada;
- municípios vizinhos e grade de coordenadas;
- escala gráfica e seta de norte;
- mini-mapas do Brasil e do estado;
- legenda e informações cartográficas;
- exportação em PNG (`3508 × 2480 px`);
- interface responsiva;
- sem frameworks ou dependências externas.

## Como usar

1. Baixe o arquivo `index.html`;
2. abra o arquivo em um navegador atualizado;
3. selecione o estado e o município;
4. ajuste as opções visuais;
5. clique em **Gerar mapa**;
6. clique em **Exportar PNG** para baixar a prancha.

A aplicação requer conexão com a internet para consultar as APIs do IBGE.

## Tecnologias

- HTML, CSS e JavaScript;
- SVG e Canvas API;
- GeoJSON;
- API de Localidades do IBGE;
- API de Malhas Territoriais do IBGE.

## Informações cartográficas

- **Fonte:** IBGE;
- **Sistema de referência:** SIRGAS 2000 — EPSG:4674;
- **Formato:** A4 paisagem;
- **Representação:** projeção equiretangular simplificada.

A escala apresentada é aproximada. Para trabalhos oficiais ou análises espaciais rigorosas, confira os dados em um software SIG.

## Licença

Distribuído sob a licença [MIT](LICENSE).

Dados territoriais e de localidades: **Instituto Brasileiro de Geografia e Estatística — IBGE**.
