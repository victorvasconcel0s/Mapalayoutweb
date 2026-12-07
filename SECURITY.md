# Política de Segurança

O CartoBrasil Studio é um aplicativo estático zero-build. Não há backend próprio nem credenciais embutidas no projeto.

## Relatando vulnerabilidades

Abra uma issue privada de segurança no GitHub, quando disponível no repositório, ou contate os mantenedores antes de publicar detalhes sensíveis. Inclua:

- arquivo ou fluxo afetado;
- passos de reprodução;
- impacto potencial;
- navegador e versão utilizados.

## Boas práticas

- Não envie tokens, cookies ou dados pessoais em plugins, projetos `.carto.json` ou camadas importadas.
- Revise plugins de terceiros antes de carregá-los: plugins executam JavaScript no navegador do usuário.
- Ao publicar mapas, confirme se as camadas importadas possuem licença compatível com redistribuição.
