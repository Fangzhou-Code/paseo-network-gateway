# Network Gateway for Paseo

[English overview](./OVERVIEW.md) · [简体中文说明](./OVERVIEW.zh-CN.md)

Use Paseo 0.22.1 or newer. Review the host access and forwarding limits in the overview before enabling routing. A new installation has one system route, all gateways allowed and routing off.

## Local use

Extract the offline archive to a permanent folder. Select the folder containing `paseo-plugin.json` under Paseo’s plugin settings. The offline archive includes the locked runtime dependencies and their license files. It has no build command. Keep the directory in place while installed.

For a clean source checkout, use Node.js and npm. From the plugin root:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run typecheck
npm.cmd test
paseo plugin install (Get-Location).Path
paseo plugin ls paseo-network-gateway
```

For changes to an existing local installation, typecheck and test first. Reload only this plugin with `paseo plugin reload paseo-network-gateway` while forwarding is off. Check the status and confirm the sidebar screen and conversation control are available. Reloading ends active tunnels and clears in-memory activity.

## Verification

Tests exercise the settings schema, client interactions with a simulated host, discovery fixtures, agent lifecycle, local HTTP and SOCKS5 forwarding, CONNECT tunnels, permissions and listing files. They do not connect to an external VPN or provider.

Run `npm.cmd run screenshots` with Chrome or Edge available. Set CHROME_PATH if needed. The offline preview uses the actual screen and Paseo translation runtime with React Native Web and fictional host data. The screenshots show the rendered plugin surface, not a desktop session. Check the final English and Simplified Chinese surfaces in Paseo before submission. Do not include private session titles, addresses or activity.

## Local artifacts

Run `node scripts/package.cjs --source` for a clean source directory or `node scripts/package.cjs` for a local offline directory. Each invocation creates a new folder under release. Development scripts and tests are available only in the source archive.

The source manifest follows the [Git installation instructions](https://paseo.sh/docs/plugins/publishing#share-through-github-or-git). Its build step uses the checked-in npm lock with lifecycle scripts disabled. The package is private to prevent accidental npm publication. No registry submission or external upload is part of these scripts. Public distribution and licensing require a separate decision by the owner.

## Upgrading from 0.4.0

On Windows, SSH routing requires the .NET Framework C# compiler already installed on the host. The plugin compiles its fixed launcher source in a private temporary directory only when SSH routing is requested. Tests use this launcher for PowerShell and direct process invocation. No launcher is included as a precompiled binary. Turn off routing and restart any affected agents before reloading the plugin.

## Upgrading from 0.3

SSH launch support and fixed UDP mappings are opt-in. No system network changes are required. The plugin language initially follows Paseo and can be overridden per device. The additional loopback tests require system OpenSSH and Git. The SSH endpoint stops before authentication.

## Upgrading from 0.2

Existing saved gateways and rules remain in place. An unsaved installation no longer assumes that a Clash port exists. Review legacy duplicate warnings before deleting redundant entries. Check your proxy bypass variables before enabling routing because existing NO_PROXY and no_proxy destinations are retained.
