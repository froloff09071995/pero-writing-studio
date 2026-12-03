# Подпись установщиков

CI (`.github/workflows/ci.yml`, задача `installers`) подписывает установщики сам, как только в репозитории появляются
секреты: **Settings → Secrets and variables → Actions → New repository secret**. Пока секретов нет, установщики
собираются неподписанными (macOS — с ad-hoc подписью), а пользователю помогает [docs/install.md](install.md).
Менять код или workflow для включения подписи не нужно.

## Windows

Нужен сертификат подписи кода (Code Signing) в формате `.pfx`: OV-сертификат у Sectigo, DigiCert, SSL.com и т. п.
EV-сертификат убирает предупреждение SmartScreen сразу, OV — после того как у подписанных файлов наберётся репутация.

| Секрет                         | Что это                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `WINDOWS_CERTIFICATE`          | `.pfx` в base64: `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))` |
| `WINDOWS_CERTIFICATE_PASSWORD` | пароль от `.pfx`                                                                  |
| `WINDOWS_TIMESTAMP_URL`        | необязательно; по умолчанию `http://timestamp.digicert.com`                       |

CI импортирует сертификат в хранилище раннера и передаёт Tauri его отпечаток (`bundle.windows.certificateThumbprint`):
подписываются `pero.exe`, MCP-сервер и `.msi`.

Сертификаты, которые нельзя выгрузить в `.pfx` (EV на токене, Azure Trusted Signing, SignPath — бесплатно для открытых
проектов), подключаются через `bundle.windows.signCommand` в Tauri: команда получает путь к файлу (`%1`) и подписывает
его своим инструментом. Это меняет шаг «Windows code signing certificate» в workflow.

## macOS

Нужен платный аккаунт Apple Developer Program ($99 в год).

1. В Xcode или на developer.apple.com создайте сертификат **Developer ID Application** и выгрузите его из «Связки ключей» в `.p12`.
2. Для нотаризации создайте пароль приложения на appleid.apple.com (Sign-In and Security → App-Specific Passwords).

| Секрет                       | Что это                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | `.p12` в base64: `base64 -i cert.p12 \| pbcopy`                                         |
| `APPLE_CERTIFICATE_PASSWORD` | пароль от `.p12`                                                                        |
| `APPLE_SIGNING_IDENTITY`     | имя сертификата: `Developer ID Application: Имя (TEAMID)`                               |
| `APPLE_ID`                   | Apple ID для нотаризации (необязательно, но без неё Gatekeeper всё равно предупреждает) |
| `APPLE_PASSWORD`             | пароль приложения для этого Apple ID                                                    |
| `APPLE_TEAM_ID`              | Team ID из аккаунта разработчика                                                        |

Tauri читает эти переменные сам: импортирует сертификат во временную связку ключей, подписывает приложение и
MCP-сервер, отправляет `.dmg` на нотаризацию и прикрепляет её результат.

## Android

APK подписывается ключом из хранилища Java (`.jks`). Ключ создаётся один раз и **хранится вечно**: обновление,
подписанное другим ключом, Android не установит поверх старого.

```sh
keytool -genkey -v -keystore pero-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias pero
```

| Секрет                      | Что это                  |
| --------------------------- | ------------------------ |
| `ANDROID_KEYSTORE`          | `.jks` в base64          |
| `ANDROID_KEYSTORE_PASSWORD` | пароль хранилища         |
| `ANDROID_KEY_ALIAS`         | псевдоним ключа (`pero`) |
| `ANDROID_KEY_PASSWORD`      | пароль ключа             |

Без этих секретов CI подписывает APK отладочным ключом: он ставится, но обновлять его придётся удалением старой версии.

## Linux

`.deb` и `.AppImage` обычно не подписывают; подлинность проверяется по `SHA256SUMS.txt` из выпуска.
