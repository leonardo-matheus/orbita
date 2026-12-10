import ftplib
import os
from pathlib import Path
import secrets
import ssl
import sys


FILES = ("images/capas.webp", "styles.css", "app.js", "api.php", "index.html")


def deploy():
    root = Path(__file__).resolve().parents[1] / "dist"
    for name in FILES:
        if not (root / name).is_file():
            raise FileNotFoundError(name)

    host = os.environ["DEPLOY_FTP_HOST"]
    username = os.environ["DEPLOY_FTP_USER"]
    password = os.environ["DEPLOY_FTP_PASSWORD"]
    destination = os.environ.get("DEPLOY_FTP_DIR") or "/"
    marker = secrets.token_hex(8)
    with ftplib.FTP_TLS(context=ssl.create_default_context(), timeout=25) as ftp:
        ftp.connect(host)
        ftp.login(username, password)
        ftp.prot_p()
        ftp.cwd(destination)
        try:
            ftp.mkd("images")
        except ftplib.error_perm:
            ftp.cwd("images")
            ftp.cwd("..")
        staged = []
        try:
            for name in FILES:
                temporary = f"{name}.upload-{marker}"
                staged.append(temporary)
                with (root / name).open("rb") as asset:
                    ftp.storbinary(f"STOR {temporary}", asset)
            for name, temporary in zip(FILES, staged):
                ftp.rename(temporary, name)
        finally:
            for temporary in staged:
                try:
                    ftp.delete(temporary)
                except ftplib.error_perm:
                    pass
    print("Arquivos publicados via FTPS.")


if __name__ == "__main__":
    try:
        deploy()
    except (ftplib.Error, OSError, KeyError, ValueError) as error:
        message = str(error)
        code = message[:3] if message[:3].isdigit() else ""
        print(f"Falha de deploy: {type(error).__name__} {code}".rstrip(), file=sys.stderr)
        sys.exit(1)
