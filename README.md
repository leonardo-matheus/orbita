# Órbita

Painel pessoal do Real-Debrid em português. O catálogo reúne coleções com capas ilustrativas por categoria. A visualização de torrents mostra status, progresso e velocidade quando disponível. O painel sugere categorias pelo nome do arquivo e permite editar título, categoria e etiquetas no MariaDB.

Em **Adicionar**, cole um magnet por linha ou selecione vários arquivos `.torrent`. Cada envio tem seu próprio resultado. Em **Hospedagem**, cole links de arquivos, como 1fichier e MEGA, para gerar links diretos conforme o suporte do Real-Debrid. O painel também gera links de download para torrents concluídos.

## Configuração

Requer PHP 8.0 ou superior com `curl`, `mbstring`, `PDO` e `pdo_mysql`, MariaDB e uma conta Real-Debrid. Operações de torrent dependem das permissões da conta.

Configure as variáveis no ambiente do PHP e no terminal usado para inicializar o banco. Guarde os valores fora do código e da pasta pública.

| Variável | Valor |
| --- | --- |
| `APP_USERNAME` | Usuário do painel. O padrão é `admin`. |
| `APP_PASSWORD_HASH` | Hash da senha gerado com `password_hash($senha, PASSWORD_DEFAULT)`. |
| `REAL_DEBRID_TOKEN` | Token pessoal do Real-Debrid. |
| `APP_DB_DSN` | DSN PDO, por exemplo `mysql:host=127.0.0.1;port=3306;dbname=orbita;charset=utf8mb4`. |
| `APP_DB_USER` | Usuário do MariaDB. |
| `APP_DB_PASSWORD` | Senha do MariaDB. |
| `APP_DB_SSL_CA` | Caminho para o certificado CA quando o MariaDB requer TLS. |
| `APP_SECURE_COOKIE` | Use `1` se o HTTPS termina em um proxy antes do PHP. |

O painel usa uma conta de administração vinculada a um token do Real-Debrid. A [página do token pessoal](https://real-debrid.com/apitoken) e a [documentação da API](https://api.real-debrid.com/) ficam no Real-Debrid.

Crie o banco vazio e execute `php bin/init-db.php` com uma conta que tenha permissão `CREATE`. Durante o uso normal, o painel precisa de `SELECT`, `INSERT`, `UPDATE` e `DELETE` nas duas tabelas criadas pelo script.

## Prévia local

Execute na raiz do projeto e abra [Órbita local](http://127.0.0.1:8788).

```sh
php -S 127.0.0.1:8788 -t public
```

## Apache

Aponte o `DocumentRoot` para `public/`, configure o PHP, habilite HTTPS e injete as variáveis no processo PHP. Mantenha `src/` e `bin/` fora do diretório público. Para aceitar torrents de até 4 MiB, configure `upload_max_filesize` em pelo menos `4M` e `post_max_size` em pelo menos `5M`. O frontend usa HTML, CSS e JavaScript e pode ser servido diretamente.

## Hospedagem compartilhada e GitHub Actions

`php bin/build.php` gera os arquivos publicáveis em `dist/`, incluindo a API PHP com suas dependências. A versão empacotada também lê `.orbita/config.json` no diretório pai do DocumentRoot. O JSON usa as variáveis da tabela como chaves e deve ficar acessível apenas ao usuário do PHP. Inicialize o MariaDB antes da primeira publicação.

O workflow valida o código em pushes na `main` e publica `dist/` por FTPS após a ativação da hospedagem. Configure as variáveis `DEPLOY_FTP_HOST`, `DEPLOY_FTP_DIR` e `DEPLOY_URL` e os secrets `DEPLOY_FTP_USER` e `DEPLOY_FTP_PASSWORD`. O caminho FTPS é relativo à raiz visível para o login. Depois de inicializar o banco e a configuração privada no servidor, defina `DEPLOY_READY=true` para habilitar a publicação.
