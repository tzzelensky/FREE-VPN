# FREE-VPN · Управление сервером

[English](#english) · [Быстрый старт](../README.md#start)

### Первый вход

Запустите установку через SSH с терминалом. Требуются systemd, apt, Python 3.10+ и доступ к репозиториям пакетов, npm и nodejs.org. Установщик ставит зависимости через apt и отдельную сборку Node в `/opt/free-vpn`. Проверяйте скрипт перед запуском от root. Для воспроизводимой установки лучше скачать проверенный архив и выполнить `sudo bash scripts/install.sh` из его корня.

Ввод адреса можно пропустить. Для подсказки установщик запрашивает внешний IP у api.ipify.org. При NAT проверьте адрес и переадресацию. Порт 443 предлагается первым. При конфликте ищется свободный порт от 8443. Установщик не настраивает firewall, Nginx и SSH. Разрешите входящие подключения к выбранному порту в сети провайдера.

С согласия администратора Certbot запрашивает [сертификат Let's Encrypt](https://letsencrypt.org/2026/03/11/shorter-certs-certbot) для домена или IP, проверка продления запускается каждые восемь часов. Для выпуска и продления нужен свободный и доступный извне TCP 80. При сбое используйте SSH и повторите настройку через пункт 4. Для туннеля нужен разрешённый TCP forwarding. Если SSH работает через другой хост или порт, замените их в команде. Адрес 127.0.0.1 доступен только на компьютере с открытым туннелем. В этом режиме публичные ссылки и вебхуки снаружи работать не будут.

Локальная проверка охватывает API, страницу входа, главную страницу, JS и сессию нового администратора. Успешный вход на главную подтверждается отдельно. Если SSH прервался, выполните `sudo free-vpn`. Смотрите этап и журнал, продолжайте после перезагрузки или отмените попытку. Журнал этапов хранится в `/etc/free-vpn/progress`. Выход из наблюдения оставляет установку в фоне.

### Telegram Mini App

При публичном HTTPS панель использует адрес \`/mysub\`. Его можно переопределить через \`TELEGRAM_WEBAPP_URL\`. Сохраните токен бота в настройках. Панель установит стандартную кнопку меню в личных чатах и добавит кнопку «Открыть приложение» к новым ответам на \`/start\`. Кнопку запуска в профиле бота (Main Mini App) владелец включает отдельно в BotFather.

Для временной проверки за NAT есть команда \`sudo free-vpn mini-tunnel\`. После подтверждения Cloudflare Quick Tunnel принимает трафик приложения, включая данные авторизации Telegram. Используется отдельный локальный порт с ограниченным набором маршрутов. Админка остаётся закрытой. После перезапуска туннеля адрес меняется, кнопка меню обновляется автоматически. Для старых сообщений повторите \`/start\`. Для отключения повторите команду. Для постоянной работы используйте собственный домен и HTTPS.

### Меню

| Пункт | Действие |
| --- | --- |
| 1 | Обновление из текущего источника, официального main, публичного форка GitHub или tar.gz. Откат меняет код. Данные восстанавливаются отдельно из копии. |
| 2 | Пересоздать службу и проверить запуск. При ошибке HTTPS доступен переход на SSH. |
| 3 | Сбросить пароль и завершить сеансы. Используйте, если пропустили выдачу пароля. Настройки второго фактора сохраняются. |
| 4 | Сменить адрес или порт, повторить выпуск сертификата. |
| 5 | Создать, проверить, восстановить или удалить копию, настроить ежедневное копирование. |
| 6 | Показать текущую ссылку и команду туннеля. |
| 7 | Оставить данные для переустановки, удалить после проверки копии или удалить всё локальное содержимое панели, включая архивы. |

Вкладка «Система» каждые 30 минут сверяет установленную версию с веткой GitHub. Для локального архива и старого менеджера без данных об источнике используется `tzzelensky/FREE-VPN@main`. Для установки откройте `sudo free-vpn` → 1 и выберите нужный источник. Если в старой панели написано «Git-обновления недоступны», выберите 1 → 2 для первого обновления с официального main. Для своего форка используйте 1 → 5.

Собирайте изменения в своём форке. Формат источника — `owner/repo@branch`. Архив должен содержать совместимую версию с менеджером. Используйте только доверенный код, он получает доступ к данным панели. Обновление останавливается при правках файлов версии и при изменениях SQL-схемы. Смена версии и создание копии требуют короткой остановки службы. Старые каталоги сохраняются, следите за местом на диске. Менеджер устанавливается отдельно, веб-обновления и изменение HTTPS через браузер заблокированы.

### Копии и перенос

1. Для режимов mysql и dual установите `mariadb-client` на обоих серверах. Используйте отдельную базу и пользователя с правами только на неё. Панель хранит окружение и данные в `/var/lib/free-vpn/<id>`. Активный каталог указан в `/etc/free-vpn/state.json`. Нестандартные внешние пути блокируют создание копии.
2. Создайте копию в пункте 5. В архив входят файлы, настройки, APP_SECRET, доступы к внешним узлам и дамп SQL при его использовании. Сессии исключены. Файлы `.fvpn` находятся в `/var/backups/free-vpn`. Для расписания пароль хранится в файле root с правами 0600. Остаются 14 автоматических копий. Храните пароль и проверенную копию отдельно от сервера.
3. Подготовьте новый VPS, установите панель, перенесите архив через SSH. Остановите прежнюю панель перед переключением, чтобы избежать дублей рассылок и обработки платежей. Выполните `sudo systemctl stop free-vpn` на исходном узле и проверьте, что он не запускается снова.
4. На новом сервере в пункте 5 выберите восстановление и введите путь и пароль архива. Для проверки потребуется пароль администратора из копии. Для SQL предоставьте новую пустую базу. До подтверждения запуска проверяются файлы и учётная запись без старта фоновых задач. Отменённый импорт SQL может оставить данные в новой базе. При следующей попытке предоставьте пустую базу.
5. Проверьте вход, подключения к узлам, разрешённые IP, Telegram и подписки. Код панели не переносит Xray, WireGuard и OpenVPN. Смена IP может потребовать новых ссылок или перенастройки DNS. Внешние базы остаются при любом удалении. Службы старых установок в /opt/vpn-admin автоматически не мигрируют.

<a id="english"></a>
## English

[Quick start](../README.en.md#start)

Use an interactive SSH session with systemd, apt and Python 3.10+. Review the installer before running it as root. To use a reviewed source archive, extract it and run `sudo bash scripts/install.sh`. The installer uses a dedicated Node installation, systemd service and build account. It leaves existing proxies, VPN services, SSH and firewall settings alone. Legacy installations require a separate migration.

Confirm the address suggested via api.ipify.org or enter your own. Open the selected HTTPS port at your provider. With your consent Certbot requests a [Let's Encrypt certificate](https://letsencrypt.org/2026/03/11/shorter-certs-certbot). TCP 80 must be free and reachable for issuance and renewal. The renewal timer runs every eight hours. If HTTPS fails, run the printed SSH command on your computer, check the SSH user, host and port, then open the local URL. SSH must allow forwarding. External subscriptions and webhooks require public access.

Run `sudo free-vpn` to reconnect, inspect progress, continue after reboot or cancel. The menu is in Russian. Select **1** to update or roll back code, **2** to repair the service, **3** to reset the password and revoke sessions, **4** to change the address or retry HTTPS, **5** for backups and migration, **6** for URLs or **7** for removal. Removal can retain data, keep a verified archive, or delete all managed local data and archives. External databases are preserved.

On managed HTTPS installations the panel derives the Mini App URL from the public origin and \`/mysub\`. Set \`TELEGRAM_WEBAPP_URL\` to override it. The bot configures the private chat menu and adds a launch button to new \`/start\` replies. Enable Main Mini App in BotFather separately if you want a profile launch button.

For temporary testing behind NAT, \`sudo free-vpn mini-tunnel\` enables or disables a Cloudflare Quick Tunnel on a separate, restricted listener. Cloudflare handles Mini App traffic including Telegram authentication data. The menu automatically follows tunnel address changes. Send \`/start\` again for a new inline button. Use a permanent HTTPS origin for production.

The System tab checks GitHub every 30 minutes. Local archives and legacy managers without source metadata use `tzzelensky/FREE-VPN@main`. For the first update on an older panel, run `sudo free-vpn` and choose 1 then 2 for official main, or 1 then 5 for your own fork.

Updates accept official main, a trusted public GitHub fork (`owner/repo@branch`) or a compatible tar.gz archive. Local edits and SQL schema changes block automatic replacement. Updates create a verified snapshot first. Rollback switches code only. Monitor disk usage as older versions remain on disk.

Backups briefly stop the service. They include managed files, credentials, APP_SECRET and a database dump in mysql or dual mode. Install `mariadb-client` for SQL. Custom external storage paths block backup. Scheduled backups retain 14 archives and store the password in a root-only file. Keep the password and a verified copy of the .fvpn file from `/var/backups/free-vpn` separately off-server.

Install the target panel and transfer the archive over SSH. Stop the old instance before switching to avoid duplicate jobs. Select **5** then **3**, provide the archive password, original administrator password and a separate empty SQL database when applicable. Data and credentials are validated before activation. A cancelled import may leave the staging database populated. Sessions are rotated. Check DNS, subscriptions, webhooks and remote node access from the new IP. Local VPN services do not migrate.
