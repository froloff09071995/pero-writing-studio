# Установка «Пера»

Установщики — на странице [Releases](https://github.com/froloff09071995/pero-writing-studio/releases), раздел **Assets** у последней версии.

> Начиная с версии 0.2.0 выпуск временно собирается только для Windows. Установщики для macOS, Linux и Android есть в версии 0.1.0.

| Система                                  | Файл                           |
| ---------------------------------------- | ------------------------------ |
| Windows 10 и 11                          | `Pero_<версия>_x64_en-US.msi`  |
| macOS 11+ на Apple Silicon (M1, M2, M3…) | `Pero_<версия>_aarch64.dmg`    |
| macOS 11+ на Intel                       | `Pero_<версия>_x64.dmg`        |
| Ubuntu, Debian, Mint                     | `pero_<версия>_amd64.deb`      |
| Любой Linux                              | `Pero_<версия>_amd64.AppImage` |
| Android                                  | `Pero_<версия>.apk` (см. ниже) |

Какой у вас Mac: меню → «Об этом Mac». «Чип Apple M…» — Apple Silicon, «Процессор Intel» — Intel.

Пока установщики не подписаны сертификатом разработчика, система при первом запуске предупреждает, что не знает издателя. Это ожидаемо: ниже — как открыть приложение и как убедиться, что файл настоящий.

## Windows

1. Скачайте `.msi` и запустите.
2. Если появилось синее окно «Система Windows защитила ваш компьютер» (SmartScreen): нажмите **Подробнее** → **Выполнить в любом случае**.
3. Дальше — обычная установка. «Перо» появится в меню «Пуск».

Обновление — так же: новый `.msi` ставится поверх старого, проекты не трогаются (они лежат в ваших папках, а не в папке программы).

## macOS

1. Откройте `.dmg` и перетащите **Pero** в папку **Программы**.
2. Первый запуск: в Программах щёлкните по Pero **правой кнопкой** → **Открыть** → в окне ещё раз **Открыть**.
   На macOS 15 и новее этой кнопки может не быть: попробуйте открыть приложение, закройте предупреждение,
   затем **Системные настройки → Конфиденциальность и безопасность**, внизу — «Pero заблокировано…» → **Всё равно открыть**.
3. Если macOS пишет, что приложение **повреждено** и его нужно переместить в корзину, — это карантин скачанного файла,
   а не порча. Откройте «Терминал» и выполните:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Pero.app
   ```

Дальше приложение открывается как обычно.

## Linux

- **deb** (Ubuntu, Debian, Mint): `sudo apt install ./pero_<версия>_amd64.deb`
- **AppImage**: `chmod +x Pero_*.AppImage`, затем запустить файл. Если не запускается — установите `libfuse2`
  (`sudo apt install libfuse2`).

## Android

Версия для Android — для чтения и правки рукописи на телефоне или планшете (см. раздел «Синхронизация»).
Нужен Android 7 или новее с обновлённым «Android System WebView» (оно обновляется через Google Play само).

1. Скачайте `.apk` на устройство.
2. Откройте его; Android попросит разрешить установку из этого источника (браузера или «Файлов») — разрешите.
3. Google Play Protect может предупредить о неизвестном разработчике: **Подробнее** → **Всё равно установить**.
4. Чтобы проекты были в общей папке `Documents/Pero` (её синхронизируют Syncthing, FolderSync и приложения облаков),
   на стартовом экране нажмите **Разрешить доступ к файлам** и включите переключатель для Pero. Без этого проекты хранятся внутри приложения.

## Синхронизация между устройствами

Проект — обычная папка. Положите её в Яндекс Диск, Dropbox, OneDrive, Google Диск, iCloud, Nextcloud или Syncthing
и откройте на другом устройстве. Если одну сцену правили в двух местах, облако оставит копию-конфликт —
«Перо» покажет её на экране **Синхронизация** (кнопка ⇅) и предложит выбрать версию. Для тех, кто пользуется Git,
там же — синхронизация через GitHub или GitLab.

## Как проверить, что файл настоящий

К каждому выпуску приложен `SHA256SUMS.txt` — контрольные суммы всех установщиков. Сравните сумму скачанного файла:

- Windows (PowerShell): `Get-FileHash .\Pero_0.2.0_x64_en-US.msi`
- macOS: `shasum -a 256 Pero_0.2.0_aarch64.dmg`
- Linux: `sha256sum pero_0.2.0_amd64.deb`

Сумма должна совпасть со строкой этого файла в `SHA256SUMS.txt`. Скачивайте установщики только со страницы Releases репозитория.

## Где лежат данные

«Перо» ничего не отправляет в интернет и не хранит рукопись у себя: всё — в папке проекта, которую вы выбрали.
Удаление программы проекты не удаляет.

Исключение — **помощник** (кнопка ✦), если вы его настроили: когда вы пишете ему, открытая сцена или карточка
уходит выбранной модели — Claude (Anthropic) или OpenAI по вашему ключу. С локальной моделью (LM Studio, Ollama,
Stable Diffusion на этом компьютере) текст никуда не уходит. Ключи хранятся только на вашем компьютере.

---

# Installing Pero (English)

Download the installer for your system from **Releases → Assets**: `.msi` (Windows), `.dmg` (macOS: `aarch64` for Apple Silicon, `x64` for Intel), `.deb` / `.AppImage` (Linux), `.apk` (Android).

Until the installers are signed, the OS warns about an unknown publisher on first launch:

- **Windows SmartScreen:** _More info_ → _Run anyway_.
- **macOS Gatekeeper:** right-click Pero in Applications → _Open_ → _Open_; on macOS 15+ use _System Settings → Privacy & Security → Open Anyway_. If macOS says the app is _damaged_, run `xattr -dr com.apple.quarantine /Applications/Pero.app` in Terminal.
- **Android:** allow installs from the source you downloaded with; in Play Protect choose _More details → Install anyway_.
- **Linux AppImage:** `chmod +x`, then run; install `libfuse2` if it does not start.

Pero sends nothing to the internet, except the optional **assistant** (✦): when you message it, the open scene or card goes to the model you chose (Claude or OpenAI with your own key); with a local model (LM Studio, Ollama, Stable Diffusion on this computer) nothing leaves your machine.

Each release includes `SHA256SUMS.txt`; compare it with `Get-FileHash` (Windows), `shasum -a 256` (macOS) or `sha256sum` (Linux).
