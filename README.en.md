![FREE-VPN — Admin panel, Telegram bot and Mini App](docs/images/cover.svg)

<p align="center">
  <a href="README.md">Русский</a> · <strong>English</strong>
  <br>
  <a href="#start">Quick start</a> · <a href="#screens">Screenshots</a> · <a href="#setup">Configuration</a> · <a href="SECURITY.md">Security (RU)</a>
</p>

**FREE-VPN** is a self-hosted dashboard for running a VPN service. You connect servers, set prices and monitor usage. Customers choose a plan in the Telegram Mini App and receive a subscription link to import into their VPN client.

You only need **Node.js 22+ and npm** to explore the dashboard. To connect clients, bring your own VPN servers. The project ships without access keys or customer accounts.

### Make it yours

Fork the repo or clone your own copy and vibe-code the features you need. Start small with a dashboard card, a new Mini App theme or a renewal reminder. Use test data while experimenting. Keep production credentials, receipts and customer data out of AI prompts.

<a id="screens"></a>
## How it works

![Dashboard showing service health, server load and API latency](docs/images/admin.png)

| Area | What you can do |
| --- | --- |
| **Servers and configurations** | Connect nodes, import keys, check availability and assemble a subscription. |
| **Customers** | Set expiration dates, traffic quotas and device limits. Renew or suspend access. |
| **Store** | Configure plans, promo codes, Telegram Stars and bank transfers. |
| **Bot and support** | Send renewal reminders, schedule announcements and reply to support requests. |

<details>
<summary><b>View customer accounts and access controls</b></summary>

![Demo customer accounts with traffic limits and expiration dates](docs/images/users.png)

</details>

### Buying a subscription in Telegram

| Choose a plan | Pay by bank transfer | Upload the receipt |
| :---: | :---: | :---: |
| [![Plans and billing periods](docs/images/shop.png)](docs/images/shop.png) | [![Transfer amount and instructions](docs/images/pay.png)](docs/images/pay.png) | [![Receipt upload](docs/images/receipt.png)](docs/images/receipt.png) |

Once payment is confirmed, the Mini App displays a personal subscription link. The customer imports it into their VPN client. All screenshots show a demo account in the Russian interface.

<a id="start"></a>
## Quick start

### Server installation

Use an interactive SSH terminal on **Debian 12 or Ubuntu 22.04/24.04** with systemd, curl and sudo. Supports x86-64 and ARM64.

```bash
curl -fsSL https://raw.githubusercontent.com/tzzelensky/FREE-VPN/main/scripts/manager/bootstrap.sh | sudo env SSH_CONNECTION="$SSH_CONNECTION" bash
```

1. Enter an IP or domain. Press Enter to accept the suggested address and free port.
2. Allow certificate issuance or choose SSH access. Save the URL, username and password shown once. If HTTPS is unavailable, run the suggested SSH command on your computer and open the local URL.
3. Sign in within two minutes or press Enter to skip waiting. Reconnect with `sudo free-vpn` after a disconnect.

External IP checks are on by default. Turn them off under Settings → System → Security to hide the indicator and stop sending the panel address to third-party checkers.

[Operations, backups and migration](docs/manager.md#english) · From an extracted archive, run `sudo bash scripts/install.sh`.

### Uninstall the panel from the server

Connect over SSH and open the removal menu.

```bash
sudo free-vpn remove
```

| Option | What happens |
| --- | --- |
| **1** | Remove the panel and keep data and settings for reinstallation. |
| **2** | Create an encrypted backup in `/var/backups/free-vpn/`. Remove the panel and data only after verification succeeds. |
| **3** | Remove the panel, settings, data and **all local FREE-VPN backups**. |
| **0** | Go back without removing anything. |

Review the files and services listed, then type `УДАЛИТЬ` to confirm. External SQL databases, websites and VPN services are preserved.

From the root of an extracted archive, the [uninstall script](scripts/uninstall.sh) opens the same menu.

```bash
sudo bash scripts/uninstall.sh
```

### Local setup

**1.** From the project root, install dependencies, generate secrets and set the administrator password.

```sh
npm ci --prefix backend
npm ci --prefix frontend
node scripts/setup-local.mjs
npm run admin:reset-password --prefix backend
```

Press Enter to generate a password and save it when shown. Manually typed passwords are visible in the terminal. The setup script creates `backend/.env` once and refuses to overwrite it.

**2.** Start the API and frontend in separate terminals from the project root.

```sh
# Terminal 1
npm run dev:api
```

```sh
# Terminal 2
npm run dev --prefix frontend -- --host localhost
```

**3.** Open the [login page](http://localhost:5173/login) and sign in as `admin`. If the dashboard does not load, check [API health](http://127.0.0.1:4000/api/health). Keep the development server off the public internet.

<a id="setup"></a>
## Before connecting your first customer

1. **Branding.** Set your service name and time zone. The default is UTC.
2. **Access.** Add a server or import configurations. Create a test customer, check the subscription link and try connecting.
3. **Telegram.** Set `PUBLIC_API_URL`, `FRONTEND_ORIGIN`, bot token, administrator IDs and the HTTPS Mini App URL ending in `/mysub`. See the [environment template](backend/.env.example). Choose polling or a webhook. Enable two-factor login after testing the bot.
4. **Payments.** Replace the sample plans, enter your payment details and test checkout. The SBP transfer flow and bank receipt checks target Russian banks.

<details>
<summary><b>Storage and backups</b></summary>

Local data lives in `$XDG_STATE_HOME/vpn-admin` or `~/.local/state/vpn-admin`. Set `DATA_PATH` to override the main JSON file path. Supported `STORAGE_MODE` values are `json` (default), `dual` and `mysql`. SQL mode still writes local files. Give each instance separate secrets, a data directory and a database.

On managed installations run `sudo free-vpn` and select 5. Store the encrypted archive and its password separately off the VPS.

</details>

<details>
<summary><b>Build and test</b></summary>

Run these commands in a clean checkout after installing dependencies. Python scenarios require Python 3 and venv.

```sh
npm run build --prefix backend
npm run build --prefix frontend
node scripts/test-isolation.mjs
npm test --prefix backend
npm test --prefix frontend
(cd frontend && npx playwright install chromium && npm run test:e2e)
bash tests/run.sh
```

For SQL, set `QA_STORAGE_MODE=mysql` and point `MYSQL_*` at a disposable database ending in `_test`. **Tests clear tables.** Run `node scripts/check-release.mjs --dist` in Git or `node scripts/check-release.mjs --archive` in a fresh archive before installing dependencies.

</details>

---

## License

FREE-VPN is licensed under the [GNU AGPL version 3](LICENSE) (`AGPL-3.0-only`). You can modify the panel and use it commercially. Keep copyright and license notices intact. When distributing a modified version, identify and date your changes, follow the AGPL terms and provide the corresponding source.

If users interact with your modified version over a network, prominently offer them the corresponding source of the exact version you run, free of charge, including the scripts needed to build and install it. For example, add a **Source code** link to the dashboard and Mini App menus. Make sure those users can access the archive. Keep secrets and live data out of it.

[Dependency licenses](THIRD_PARTY.md) · [Data handling (RU)](SECURITY.md)
